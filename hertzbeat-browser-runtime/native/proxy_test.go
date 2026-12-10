// Licensed to the Apache Software Foundation (ASF) under one or more
// contributor license agreements.  See the NOTICE file distributed with
// this work for additional information regarding copyright ownership.
// The ASF licenses this file to You under the Apache License, Version 2.0
// (the "License"); you may not use this file except in compliance with
// the License.  You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"time"
)

func fixtureEngine(t *testing.T, policy Policy) *engine {
	t.Helper()
	owner, err := newEngine()
	if err != nil {
		t.Fatal(err)
	}
	owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
		return []net.IP{net.ParseIP("10.23.1.2")}, nil
	}
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(owner.close)
	return owner
}

func TestHTTPEntryPinsNumericDialAndRechecksEveryRequest(t *testing.T) {
	owner := fixtureEngine(t, testPolicy())
	var calls atomic.Int32
	owner.dial = func(_ context.Context, network, address string) (net.Conn, error) {
		if network != "tcp" || address != "10.23.1.2:8080" {
			t.Errorf("unexpected endpoint %s %s", network, address)
		}
		calls.Add(1)
		client, server := net.Pipe()
		go func() {
			defer server.Close()
			request, err := http.ReadRequest(bufio.NewReader(server))
			if err == nil && request.Host == "service.example:8080" {
				_, _ = io.WriteString(server, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
			}
		}()
		return client, nil
	}
	proxy := httptest.NewServer(owner)
	defer proxy.Close()
	proxyURL, _ := url.Parse(proxy.URL)
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}, Timeout: time.Second}
	for range 2 {
		response, err := client.Get("http://service.example:8080/fixture")
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(response.Body)
		_ = response.Body.Close()
		if response.StatusCode != 200 || string(body) != "ok" {
			t.Fatalf("response %d %q", response.StatusCode, body)
		}
	}
	if calls.Load() != 2 {
		t.Fatalf("HTTP reused a previous authorization dial: %d", calls.Load())
	}
	request, _ := http.NewRequest("GET", "http://service.example:8080/fixture", nil)
	request.Header.Set("X-Upstream-Https-Proxy", "http://10.23.1.2:8080")
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != 403 || calls.Load() != 2 {
		t.Fatal("web header altered authority")
	}
}

func TestMixedAndRotatedDNSFailBeforeNumericDial(t *testing.T) {
	owner := fixtureEngine(t, testPolicy())
	owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
		return []net.IP{net.ParseIP("10.23.1.2"), net.ParseIP("10.24.1.2")}, nil
	}
	var calls atomic.Int32
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		calls.Add(1)
		return nil, fmt.Errorf("unexpected dial")
	}
	for range 3 {
		request := httptest.NewRequest("GET", "http://service.example:8080/fixture", nil)
		response := httptest.NewRecorder()
		owner.ServeHTTP(response, request)
		if response.Code != 403 {
			t.Fatal("mixed private answer passed")
		}
	}
	if calls.Load() != 0 || len(owner.pending) != 1 || owner.pending[0].Reason != "TARGET_ADDRESS_CHANGED" {
		t.Fatal("mixed answer escaped or pending was not deduplicated")
	}
	owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
		return []net.IP{net.ParseIP("169.254.169.254")}, nil
	}
	target := owner.current.inspect("http://service.example:8080")
	if target.Eligibility != "HARD_DENY" {
		t.Fatal("metadata rotation remained approvable")
	}
}

func TestCONNECTSurvivesUnrelatedAdditionAndClosesOnRevocation(t *testing.T) {
	policy := testPolicy()
	policy.Grants[0].Origin = "https://service.example:8443"
	owner := fixtureEngine(t, policy)
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		client, server := net.Pipe()
		go func() { defer server.Close(); _, _ = io.Copy(server, server) }()
		return client, nil
	}
	proxy := httptest.NewServer(owner)
	defer proxy.Close()
	connection, err := net.Dial("tcp", proxy.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer connection.Close()
	_ = connection.SetDeadline(time.Now().Add(2 * time.Second))
	_, _ = io.WriteString(connection, "CONNECT service.example:8443 HTTP/1.1\r\nHost: service.example:8443\r\n\r\n")
	reader := bufio.NewReader(connection)
	response, err := http.ReadResponse(reader, &http.Request{Method: "CONNECT"})
	if err != nil || response.StatusCode != 200 {
		t.Fatalf("CONNECT failed: %v %v", response, err)
	}
	policy.Binding.Revision = "1"
	policy.Grants = append(policy.Grants, Grant{Origin: "https://cdn.example:443", Addresses: []string{"1.1.1.1"}})
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
		t.Fatal(err)
	}
	_, err = io.WriteString(connection, "opaque")
	buffer := make([]byte, 6)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = io.ReadFull(reader, buffer); err != nil || string(buffer) != "opaque" {
		t.Fatalf("addition interrupted root tunnel: %v", err)
	}
	policy.Binding.Revision = "2"
	policy.Grants = policy.Grants[1:]
	if _, err := owner.apply(policy, "127.0.0.1:5300", "1"); err != nil {
		t.Fatal(err)
	}
	if _, err := reader.ReadByte(); err == nil {
		t.Fatal("revoked tunnel stayed open after ACK")
	}
}

func TestRevocationWaitsForRacingDialCancellation(t *testing.T) {
	policy := testPolicy()
	owner := fixtureEngine(t, policy)
	started, cancelled := make(chan struct{}), make(chan struct{})
	owner.dial = func(ctx context.Context, _, _ string) (net.Conn, error) {
		close(started)
		<-ctx.Done()
		close(cancelled)
		return nil, ctx.Err()
	}
	request := httptest.NewRequest("GET", "http://service.example:8080/fixture", nil)
	done := make(chan struct{})
	go func() { defer close(done); owner.ServeHTTP(httptest.NewRecorder(), request) }()
	<-started
	policy.Binding.Revision, policy.Grants = "1", []Grant{}
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-cancelled:
	default:
		t.Fatal("ACK preceded pending dial cancellation")
	}
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("cancelled request hung")
	}
}

func TestOwnerAndRevisionCannotChangeDuringApply(t *testing.T) {
	policy := testPolicy()
	owner := fixtureEngine(t, policy)
	for _, field := range []string{"principal", "workspace", "rootFlowId", "targetId", "collectorZone", "browserSessionId"} {
		encoded, _ := json.Marshal(policy)
		var changed Policy
		_ = json.Unmarshal(encoded, &changed)
		changed.Binding.Revision = "1"
		switch field {
		case "principal":
			changed.Binding.Principal = "other"
		case "workspace":
			changed.Binding.Workspace = "other"
		case "rootFlowId":
			changed.Binding.RootFlowID = "other"
		case "targetId":
			changed.Binding.TargetID = "other"
		case "collectorZone":
			changed.Binding.CollectorZone = "other"
		case "browserSessionId":
			changed.Binding.BrowserSessionID = "other"
		}
		if _, err := owner.apply(changed, "127.0.0.1:5300", "0"); err == nil {
			t.Fatalf("changed %s owner accepted", field)
		}
	}
	policy.Binding.Revision = "2"
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err == nil {
		t.Fatal("skipped revision accepted")
	}
}

func TestSharedPrivateIPDoesNotAuthorizeAnotherOriginOrPort(t *testing.T) {
	owner := fixtureEngine(t, testPolicy())
	var calls atomic.Int32
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		calls.Add(1)
		return nil, fmt.Errorf("unexpected dial")
	}
	for _, target := range []string{"http://other.example:8080/fixture", "http://service.example:8081/fixture"} {
		response := httptest.NewRecorder()
		owner.ServeHTTP(response, httptest.NewRequest("GET", target, nil))
		if response.Code != 403 {
			t.Fatal("IP pin expanded origin authority")
		}
	}
	if calls.Load() != 0 {
		t.Fatal("unapproved origin dialed")
	}
}

func TestOriginalWireHostMustAgreeWithAbsoluteRequestAuthority(t *testing.T) {
	owner := fixtureEngine(t, testPolicy())
	var calls atomic.Int32
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		calls.Add(1)
		client, server := net.Pipe()
		go func() {
			defer server.Close()
			_, _ = http.ReadRequest(bufio.NewReader(server))
			_, _ = io.WriteString(server, "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
		}()
		return client, nil
	}
	proxy := httptest.NewUnstartedServer(owner)
	proxy.Listener = authorityListener{proxy.Listener}
	proxy.Config.SetKeepAlivesEnabled(false)
	proxy.Start()
	defer proxy.Close()
	connection, err := net.Dial("tcp", proxy.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer connection.Close()
	_ = connection.SetDeadline(time.Now().Add(time.Second))
	_, _ = io.WriteString(connection, "GET http://service.example:8080/fixture HTTP/1.1\r\nHost: other.example:8080\r\nConnection: close\r\n\r\n")
	response, err := http.ReadResponse(bufio.NewReader(connection), nil)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode < 400 || calls.Load() != 0 {
		t.Fatal("Go parser discarded the original Host before authority validation")
	}
}

func TestAppliedPolicyDoesNotShareCallerSlices(t *testing.T) {
	policy := testPolicy()
	owner := fixtureEngine(t, policy)
	policy.Grants[0].Addresses[0] = "10.24.1.2"
	policy.ProtectedAddresses[0] = "10.25.1.2"
	if owner.current.policy.Grants[0].Addresses[0] != "10.23.1.2" || owner.current.policy.ProtectedAddresses[0] != "10.254.254.254" {
		t.Fatal("applied immutable policy shared caller backing storage")
	}
}

func TestWireValidationReplaysPostBodyWithoutModification(t *testing.T) {
	owner := fixtureEngine(t, testPolicy())
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		client, server := net.Pipe()
		go func() {
			defer server.Close()
			request, err := http.ReadRequest(bufio.NewReader(server))
			if err != nil {
				return
			}
			body, _ := io.ReadAll(request.Body)
			if request.Method == "POST" && string(body) == "fixture" {
				_, _ = io.WriteString(server, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
			}
		}()
		return client, nil
	}
	proxy := httptest.NewUnstartedServer(owner)
	proxy.Listener = authorityListener{proxy.Listener}
	proxy.Config.SetKeepAlivesEnabled(false)
	proxy.Start()
	defer proxy.Close()
	connection, err := net.Dial("tcp", proxy.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer connection.Close()
	_ = connection.SetDeadline(time.Now().Add(time.Second))
	_, _ = io.WriteString(connection, "POST http://service.example:8080/fixture HTTP/1.1\r\nHost: service.example:8080\r\nContent-Length: 7\r\nConnection: close\r\n\r\nfixture")
	response, err := http.ReadResponse(bufio.NewReader(connection), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		t.Fatalf("legitimate POST failed: %d", response.StatusCode)
	}
}

func TestTrackedHTTPClientFlushesBeforeServerClosure(t *testing.T) {
	owner := fixtureEngine(t, testPolicy())
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		client, server := net.Pipe()
		go func() {
			defer server.Close()
			_, _ = http.ReadRequest(bufio.NewReader(server))
			_, _ = io.WriteString(server, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
		}()
		return client, nil
	}
	proxy := httptest.NewUnstartedServer(owner)
	proxy.Listener = authorityListener{proxy.Listener}
	proxy.Config.SetKeepAlivesEnabled(false)
	proxy.Config.ConnContext = func(ctx context.Context, connection net.Conn) context.Context {
		return context.WithValue(ctx, clientConnectionKey{}, connection)
	}
	proxy.Config.ConnState = func(connection net.Conn, state http.ConnState) {
		if state == http.StateClosed {
			owner.releaseClient(connection)
		}
	}
	proxy.Start()
	defer proxy.Close()
	proxyURL, _ := url.Parse(proxy.URL)
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}, Timeout: time.Second}
	response, err := client.Get("http://service.example:8080/fixture")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil || response.StatusCode != 200 || string(body) != "ok" {
		t.Fatalf("tracked HTTP response failed: %v", err)
	}
}

func TestClosedProxyCannotBeReassignedToAnotherOwner(t *testing.T) {
	policy := testPolicy()
	owner := fixtureEngine(t, policy)
	owner.close()
	policy.Binding.Principal = "replacement"
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err == nil {
		t.Fatal("closed private scope accepted a new owner")
	}
}

func TestPurposeRevocationClosesTunnelWhileDocumentPinRemains(t *testing.T) {
	policy := testPolicy()
	policy.Grants[0].Origin = "https://service.example:8443"
	owner := fixtureEngine(t, policy)
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		client, server := net.Pipe()
		go func() { defer server.Close(); _, _ = io.Copy(server, server) }()
		return client, nil
	}
	proxy := httptest.NewServer(owner)
	defer proxy.Close()
	connection, err := net.Dial("tcp", proxy.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer connection.Close()
	_ = connection.SetDeadline(time.Now().Add(time.Second))
	_, _ = io.WriteString(connection, "CONNECT service.example:8443 HTTP/1.1\r\nHost: service.example:8443\r\n\r\n")
	reader := bufio.NewReader(connection)
	response, err := http.ReadResponse(reader, &http.Request{Method: "CONNECT"})
	if err != nil || response.StatusCode != 200 {
		t.Fatal("fixture tunnel failed")
	}
	policy.Binding.Revision = "1"
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0", "https://service.example:8443"); err != nil {
		t.Fatal(err)
	}
	if owner.current.grant("https://service.example:8443") == nil {
		t.Fatal("document transport pin was removed")
	}
	if _, err := reader.ReadByte(); err == nil {
		t.Fatal("purpose-revoked tunnel survived ACK")
	}
}

func TestIPv6DefaultPortHTTPPreservesHostAndPinsNumericDial(t *testing.T) {
	policy := testPolicy()
	address := "2606:4700:4700::1111"
	policy.Grants = []Grant{{Origin: "http://[" + address + "]:80", Addresses: []string{address}}}
	owner := fixtureEngine(t, policy)
	var calls atomic.Int32
	owner.dial = func(_ context.Context, network, endpoint string) (net.Conn, error) {
		if network != "tcp" || endpoint != "["+address+"]:80" {
			t.Errorf("unexpected numeric dial: %s %s", network, endpoint)
		}
		calls.Add(1)
		client, server := net.Pipe()
		go func() {
			defer server.Close()
			request, err := http.ReadRequest(bufio.NewReader(server))
			if err == nil && request.Host == "["+address+"]" {
				_, _ = io.WriteString(server, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
			}
		}()
		return client, nil
	}
	proxy := httptest.NewServer(owner)
	defer proxy.Close()
	proxyURL, _ := url.Parse(proxy.URL)
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(proxyURL)}, Timeout: time.Second}
	response, err := client.Get("http://[" + address + "]/fixture")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	if response.StatusCode != 200 || string(body) != "ok" || calls.Load() != 1 {
		t.Fatalf("IPv6 HTTP failed: status=%d body=%q calls=%d", response.StatusCode, body, calls.Load())
	}
}
