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
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"syscall"
	"testing"
	"time"
)

func TestHTTPCancelLoggerCancellationRevocationAndExpiry(t *testing.T) {
	for _, mode := range []string{"request-cancel", "revoke", "root-expiry"} {
		for _, lateConnection := range []bool{false, true} {
			name := mode
			if lateConnection {
				name += "-late-connection"
			}
			t.Run(name, func(t *testing.T) {
				policy := fallbackPolicy()
				policy.Grants[0].Origin = "http://service.example:8080"
				if mode == "root-expiry" {
					policy.Binding.ExpiresAt = time.Now().Add(250 * time.Millisecond).UnixMilli()
				}
				owner := fallbackEngine(t, policy, fallbackIPv6, fallbackIPv4)
				requestContext, cancel := context.WithCancel(context.Background())
				t.Cleanup(cancel)
				started, done, dialDone := make(chan struct{}), make(chan struct{}), make(chan struct{})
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
				original := owner.current.proxy.Tr.DialContext
				owner.current.proxy.Tr.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
					defer close(dialDone)
					connection, err := original(ctx, network, address)
					if lateConnection {
						select {
						case <-late.closed:
						default:
							t.Error("late connection was not closed before dial completion")
						}
						if connection != nil || err == nil {
							t.Error("late success escaped the cancelled native dial")
						}
					}
					return connection, err
				}
				request := httptest.NewRequest(http.MethodGet, "http://service.example:8080/fixture", nil).WithContext(requestContext)
				go func() { defer close(done); owner.ServeHTTP(httptest.NewRecorder(), request) }()
				t.Cleanup(func() {
					cancel()
					owner.close()
					select {
					case <-done:
					case <-time.After(time.Second):
						t.Error("cancelled HTTP request did not close")
					}
					select {
					case <-dialDone:
					case <-time.After(time.Second):
						t.Error("cancelled HTTP dial/logging did not close")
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
				// Transport may finish the response before its asynchronous dial and cleanup.
				select {
				case <-dialDone:
				case <-time.After(time.Second):
					t.Fatal("cancelled HTTP dial/logging did not settle")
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
