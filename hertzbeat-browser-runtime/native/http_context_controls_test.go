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
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

func TestHTTPContextStatusControls(t *testing.T) {
	for _, scenario := range []struct {
		name   string
		status int
		dials  int32
	}{
		{"normal", 200, 1}, {"native-authorization-deny", 403, 0}, {"outer-dns-deny", 403, 0},
		{"smoke-dns-deny", 500, 0}, {"connect-timeout", 504, 1}, {"connect-unreachable", 502, 1},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			policy := fallbackPolicy()
			policy.Grants[0].Origin = "http://service.example:8080"
			policy.Grants[0].Addresses = []string{fallbackIPv4}
			if scenario.name == "native-authorization-deny" {
				policy.Grants = []Grant{}
			}
			owner := fallbackEngine(t, policy, fallbackIPv4)
			var lookups, dials atomic.Int32
			owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
				count := lookups.Add(1)
				if scenario.name == "outer-dns-deny" || scenario.name == "smoke-dns-deny" && count > 1 {
					return nil, errors.New("SYNTHETIC_DNS_UNRESOLVED")
				}
				return []net.IP{net.ParseIP(fallbackIPv4)}, nil
			}
			owner.dial = func(ctx context.Context, network, address string) (net.Conn, error) {
				dials.Add(1)
				if network != "tcp" || address != fallbackIPv4+":8080" {
					t.Errorf("changed HTTP numeric enforcement: %s %s", network, address)
				}
				if _, ok := ctx.Deadline(); !ok {
					t.Error("HTTP dial lost its deadline")
				}
				if scenario.name == "connect-timeout" {
					return nil, &net.OpError{Op: "dial", Net: "tcp", Err: &net.DNSError{Err: "synthetic-timeout", IsTimeout: true}}
				}
				if scenario.name == "connect-unreachable" {
					return nil, &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ENETUNREACH}
				}
				client, server := net.Pipe()
				done := make(chan struct{})
				go func() {
					defer close(done)
					defer server.Close()
					request, err := http.ReadRequest(bufio.NewReader(server))
					if err != nil || request.Host != "service.example:8080" {
						t.Error("HTTP context isolation changed the forwarded host")
						return
					}
					_, _ = io.WriteString(server, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
				}()
				t.Cleanup(func() {
					_ = client.Close()
					_ = server.Close()
					select {
					case <-done:
					case <-time.After(time.Second):
						t.Error("synthetic HTTP server did not close")
					}
				})
				return client, nil
			}
			response := httptest.NewRecorder()
			owner.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "http://service.example:8080/fixture", nil))
			if response.Code != scenario.status || dials.Load() != scenario.dials {
				t.Fatalf("HTTP classification changed: status=%d dials=%d", response.Code, dials.Load())
			}
			if response.Code == 200 && response.Body.String() != "ok" {
				t.Fatal("normal synthetic HTTP forwarding changed")
			}
			t.Logf("HTTP_CONTROL mode=%s status=%d dials=%d lookups=%d", scenario.name, response.Code, dials.Load(), lookups.Load())
		})
	}
}

func TestHTTPContextCancelResponseDoesNotWaitForAsyncDial(t *testing.T) {
	policy := fallbackPolicy()
	policy.Grants[0].Origin = "http://service.example:8080"
	policy.Grants[0].Addresses = []string{fallbackIPv4}
	owner := fallbackEngine(t, policy, fallbackIPv4)
	ctx, cancel := context.WithCancel(context.Background())
	started, release, dialDone, responseDone := make(chan struct{}), make(chan struct{}), make(chan struct{}), make(chan struct{})
	var once sync.Once
	releaseDial := func() { once.Do(func() { close(release) }) }
	owner.dial = func(ctx context.Context, _, _ string) (net.Conn, error) {
		close(started)
		<-ctx.Done()
		<-release
		return nil, &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ENETUNREACH}
	}
	original := owner.current.proxy.Tr.DialContext
	owner.current.proxy.Tr.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		defer close(dialDone)
		return original(ctx, network, address)
	}
	t.Cleanup(func() {
		cancel()
		releaseDial()
		owner.close()
		select {
		case <-dialDone:
		case <-time.After(time.Second):
			t.Error("delayed HTTP dial did not close")
		}
	})
	response := httptest.NewRecorder()
	go func() {
		defer close(responseDone)
		owner.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "http://service.example:8080/fixture", nil).WithContext(ctx))
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("HTTP dial did not start")
	}
	cancel()
	select {
	case <-responseDone:
	case <-time.After(time.Second):
		t.Fatal("request cancellation waited for asynchronous dial/logging completion")
	}
	if response.Code != 500 {
		t.Fatalf("HTTP cancellation classification changed: %d", response.Code)
	}
	t.Logf("HTTP_CONTROL mode=request-cancel status=%d responseBeforeDialDone=true", response.Code)
	releaseDial()
	select {
	case <-dialDone:
	case <-time.After(time.Second):
		t.Fatal("released HTTP dial did not settle")
	}
}
