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
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

const fallbackIPv6 = "2606:4700::1111"
const fallbackIPv4 = "9.9.9.9"

func fallbackPolicy() Policy {
	policy := testPolicy()
	policy.Grants = []Grant{{Origin: "https://service.example:8443", Addresses: []string{fallbackIPv6, fallbackIPv4}}}
	return policy
}

func fallbackEngine(t *testing.T, policy Policy, addresses ...string) *engine {
	t.Helper()
	owner := fixtureEngine(t, policy)
	owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
		ips := make([]net.IP, 0, len(addresses))
		for _, address := range addresses {
			ips = append(ips, net.ParseIP(address))
		}
		return ips, nil
	}
	return owner
}

func fallbackConnect(t *testing.T, owner *engine) (net.Conn, *bufio.Reader, int) {
	t.Helper()
	proxy := httptest.NewServer(owner)
	t.Cleanup(proxy.Close)
	connection, err := net.Dial("tcp", proxy.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	_ = connection.SetDeadline(time.Now().Add(2 * time.Second))
	_, err = io.WriteString(connection, "CONNECT service.example:8443 HTTP/1.1\r\nHost: service.example:8443\r\n\r\n")
	if err != nil {
		t.Fatal(err)
	}
	reader := bufio.NewReader(connection)
	response, err := http.ReadResponse(reader, &http.Request{Method: http.MethodConnect})
	if err != nil {
		t.Fatal(err)
	}
	return connection, reader, response.StatusCode
}

func fallbackEcho(t *testing.T) net.Conn {
	t.Helper()
	client, server := net.Pipe()
	done := make(chan struct{})
	go func() { defer close(done); _, _ = io.Copy(server, server) }()
	t.Cleanup(func() {
		_ = client.Close()
		_ = server.Close()
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Error("synthetic echo did not close")
		}
	})
	return client
}

func fallbackCheckEcho(t *testing.T, connection net.Conn, reader *bufio.Reader) {
	t.Helper()
	if _, err := io.WriteString(connection, "opaque"); err != nil {
		t.Fatal(err)
	}
	buffer := make([]byte, 6)
	if _, err := io.ReadFull(reader, buffer); err != nil || string(buffer) != "opaque" {
		t.Fatalf("synthetic tunnel echo failed: %v", err)
	}
}

func TestDialFallbackCONNECTUsesNextVerifiedNumericPinAndTracksWinner(t *testing.T) {
	policy := fallbackPolicy()
	owner := fallbackEngine(t, policy, fallbackIPv6, fallbackIPv4)
	var mu sync.Mutex
	var attempts []string
	var deadlines []time.Time
	owner.dial = func(ctx context.Context, network, address string) (net.Conn, error) {
		deadline, ok := ctx.Deadline()
		if network != "tcp" || !ok {
			t.Error("dial lost TCP network or total connection deadline")
		}
		mu.Lock()
		attempts = append(attempts, address)
		deadlines = append(deadlines, deadline)
		mu.Unlock()
		if address == "["+fallbackIPv6+"]:8443" {
			return nil, &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ENETUNREACH}
		}
		if address != fallbackIPv4+":8443" {
			t.Errorf("unexpected numeric endpoint: %s", address)
			return nil, errDenied
		}
		return fallbackEcho(t), nil
	}
	connection, reader, status := fallbackConnect(t, owner)
	mu.Lock()
	called, bounded := append([]string{}, attempts...), append([]time.Time{}, deadlines...)
	mu.Unlock()
	if status != 200 {
		t.Fatalf("CONNECT status %d after numeric dial attempts %v", status, called)
	}
	if !reflect.DeepEqual(called, []string{"[" + fallbackIPv6 + "]:8443", fallbackIPv4 + ":8443"}) ||
		len(bounded) != 2 || !bounded[0].Equal(bounded[1]) {
		t.Fatal("fallback changed origin/port or reset the connection deadline")
	}
	fallbackCheckEcho(t, connection, reader)
	owner.mu.Lock()
	for tracked := range owner.connections {
		if tracked.authority.established.Load() && tracked.authority.endpoint.Load() != fallbackIPv4+":8443" {
			t.Error("tracked connection retained the failed candidate instead of the winner")
		}
	}
	owner.mu.Unlock()
	policy.Binding.Revision = "1"
	policy.Grants = append(policy.Grants, Grant{Origin: "https://unrelated.example:443", Addresses: []string{"1.1.1.1"}})
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
		t.Fatal(err)
	}
	fallbackCheckEcho(t, connection, reader)
	policy.Binding.Revision, policy.Grants = "2", []Grant{}
	if _, err := owner.apply(policy, "127.0.0.1:5300", "1"); err != nil {
		t.Fatal(err)
	}
	if _, err := reader.ReadByte(); err == nil {
		t.Fatal("revoked fallback winner remained connected")
	}
}

func TestDialFallbackNeverAddsGrantOnlyOrNewLookupAddresses(t *testing.T) {
	for _, mode := range []string{"grant-only", "second-lookup"} {
		t.Run(mode, func(t *testing.T) {
			policy := fallbackPolicy()
			policy.Grants[0].Addresses = append([]string{"1.1.1.1"}, policy.Grants[0].Addresses...)
			owner := fallbackEngine(t, policy, fallbackIPv6)
			if mode == "second-lookup" {
				var lookups atomic.Int32
				owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
					address := fallbackIPv6
					if lookups.Add(1) > 1 {
						address = fallbackIPv4
					}
					return []net.IP{net.ParseIP(address)}, nil
				}
			}
			var attempts atomic.Int32
			owner.dial = func(_ context.Context, _, address string) (net.Conn, error) {
				attempts.Add(1)
				if address != "["+fallbackIPv6+"]:8443" {
					t.Errorf("dial escaped the ServeHTTP verified snapshot: %s", address)
				}
				return nil, &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ENETUNREACH}
			}
			_, _, status := fallbackConnect(t, owner)
			want := int32(1)
			if mode == "second-lookup" {
				want = 0
			}
			if status < 400 || attempts.Load() != want {
				t.Fatalf("unverified candidates reached dial: status=%d attempts=%d", status, attempts.Load())
			}
		})
	}
}

type fallbackObservedConn struct {
	net.Conn
	closed chan struct{}
	once   sync.Once
}

func (connection *fallbackObservedConn) Close() error {
	connection.once.Do(func() { close(connection.closed) })
	return connection.Conn.Close()
}

func fallbackObservable(t *testing.T) *fallbackObservedConn {
	t.Helper()
	client, server := net.Pipe()
	connection := &fallbackObservedConn{Conn: client, closed: make(chan struct{})}
	t.Cleanup(func() { _ = connection.Close(); _ = server.Close() })
	return connection
}

func TestDialFallbackClosesFailedConnectionsAndBoundsAllFailures(t *testing.T) {
	for _, allFail := range []bool{false, true} {
		t.Run(map[bool]string{false: "winner", true: "all-failed"}[allFail], func(t *testing.T) {
			owner := fallbackEngine(t, fallbackPolicy(), fallbackIPv6, fallbackIPv4)
			failed := []*fallbackObservedConn{fallbackObservable(t), fallbackObservable(t)}
			var attempts atomic.Int32
			owner.dial = func(context.Context, string, string) (net.Conn, error) {
				index := int(attempts.Add(1)) - 1
				if index >= 2 {
					t.Error("fallback repeated or expanded a candidate")
					return nil, errDenied
				}
				if index == 1 {
					select {
					case <-failed[0].closed:
					default:
						t.Error("next attempt preceded failed-connection closure")
					}
					if !allFail {
						return fallbackEcho(t), nil
					}
				}
				return failed[index], &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ENETUNREACH}
			}
			connection, reader, status := fallbackConnect(t, owner)
			if attempts.Load() != 2 || allFail && status != 502 || !allFail && status != 200 {
				t.Fatalf("unexpected bounded fallback result: attempts=%d status=%d", attempts.Load(), status)
			}
			count := 1
			if allFail {
				count = 2
			} else {
				fallbackCheckEcho(t, connection, reader)
			}
			for _, value := range failed[:count] {
				select {
				case <-value.closed:
				default:
					t.Fatal("failed dial returned an unclosed connection")
				}
			}
		})
	}
}

type fallbackHijackWriter struct {
	*httptest.ResponseRecorder
	connection net.Conn
}

func (writer fallbackHijackWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	return writer.connection, bufio.NewReadWriter(bufio.NewReader(writer.connection), bufio.NewWriter(writer.connection)), nil
}

func fallbackPendingConnect(t *testing.T, owner *engine, ctx context.Context) <-chan struct{} {
	t.Helper()
	server, client := net.Pipe()
	drained := make(chan struct{})
	go func() { defer close(drained); _, _ = io.Copy(io.Discard, client) }()
	t.Cleanup(func() {
		_ = server.Close()
		_ = client.Close()
		select {
		case <-drained:
		case <-time.After(time.Second):
			t.Error("synthetic CONNECT client did not close")
		}
	})
	request := &http.Request{Method: http.MethodConnect, Host: "service.example:8443", RequestURI: "service.example:8443",
		URL: &url.URL{Host: "service.example:8443"}, Header: make(http.Header), ProtoMajor: 1, ProtoMinor: 1}
	done := make(chan struct{})
	go func() {
		defer close(done)
		owner.ServeHTTP(fallbackHijackWriter{httptest.NewRecorder(), server}, request.WithContext(ctx))
	}()
	return done
}

func TestDialFallbackCancellationRevocationAndExpiryStopNextAttempt(t *testing.T) {
	for _, mode := range []string{"request-cancel", "revoke", "root-expiry"} {
		for _, lateConnection := range []bool{false, true} {
			name := mode
			if lateConnection {
				name += "-late-connection"
			}
			t.Run(name, func(t *testing.T) {
				policy := fallbackPolicy()
				if mode == "root-expiry" {
					policy.Binding.ExpiresAt = time.Now().Add(250 * time.Millisecond).UnixMilli()
				}
				owner := fallbackEngine(t, policy, fallbackIPv6, fallbackIPv4)
				requestContext, cancel := context.WithCancel(context.Background())
				t.Cleanup(cancel)
				started := make(chan struct{})
				var attempts atomic.Int32
				late := fallbackObservable(t)
				owner.dial = func(ctx context.Context, _, _ string) (net.Conn, error) {
					if attempts.Add(1) != 1 {
						t.Error("cancelled owner continued to another candidate")
						return nil, errDenied
					}
					close(started)
					<-ctx.Done()
					if lateConnection {
						return late, nil
					}
					return nil, &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ENETUNREACH}
				}
				done := fallbackPendingConnect(t, owner, requestContext)
				t.Cleanup(func() {
					cancel()
					owner.close()
					select {
					case <-done:
					case <-time.After(time.Second):
						t.Error("cancelled CONNECT request did not close")
					}
				})
				select {
				case <-started:
				case <-time.After(time.Second):
					t.Fatal("first numeric attempt did not start")
				}
				if mode == "request-cancel" {
					cancel()
				} else if mode == "revoke" {
					policy.Binding.Revision, policy.Grants = "1", []Grant{}
					if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
						t.Fatal(err)
					}
				}
				select {
				case <-done:
				case <-time.After(time.Second):
					t.Fatal("cancelled fallback did not settle")
				}
				if attempts.Load() != 1 {
					t.Fatal("fallback continued after cancellation, revocation or expiry")
				}
				if lateConnection {
					select {
					case <-late.closed:
					default:
						t.Fatal("late successful connection escaped cancellation")
					}
				}
			})
		}
	}
}
