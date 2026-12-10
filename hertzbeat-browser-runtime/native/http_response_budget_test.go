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
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stripe/goproxy"
)

func budgetProxyClient(t *testing.T, owner *engine, writeTimeout time.Duration) *http.Client {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := newProxyHTTPServer(owner)
	server.WriteTimeout = writeTimeout
	done := make(chan struct{})
	go func() { defer close(done); _ = server.Serve(authorityListener{listener}) }()
	transport := &http.Transport{Proxy: http.ProxyURL(&url.URL{Scheme: "http", Host: listener.Addr().String()})}
	t.Cleanup(func() { transport.CloseIdleConnections(); _ = server.Close(); <-done })
	return &http.Client{Transport: transport, Timeout: 20 * time.Second}
}

func TestHTTPResourceResponseSurvivesOldTenSecondWriteDeadline(t *testing.T) {
	for _, tc := range []struct {
		name     string
		budget   time.Duration
		complete bool
	}{
		{"old-limit-reproduces-truncation", 10 * time.Second, false},
		{"bounded-download-completes", httpResponseBudget, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			owner := fixtureEngine(t, testPolicy())
			owner.current.proxy.OnRequest().DoFunc(func(r *http.Request, _ *goproxy.ProxyCtx) (*http.Request, *http.Response) {
				deadline, ok := r.Context().Deadline()
				remaining := time.Until(deadline)
				if !ok || remaining <= 0 || remaining > httpResponseBudget {
					t.Errorf("ordinary HTTP lacks bounded request context: deadline=%v remaining=%v", ok, remaining)
				}
				return r, nil
			})
			expected := bytes.Repeat([]byte("x"), 128*1024)
			owner.dial = func(context.Context, string, string) (net.Conn, error) {
				client, upstream := net.Pipe()
				go func() {
					defer upstream.Close()
					_, err := http.ReadRequest(bufio.NewReader(upstream))
					if err != nil {
						return
					}
					if _, err = fmt.Fprintf(upstream, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n", len(expected)); err != nil {
						return
					}
					if _, err = upstream.Write(expected[:64*1024]); err != nil {
						return
					}
					// Below the unchanged upstream idle bound, but beyond the old absolute write bound.
					time.Sleep(11 * time.Second)
					_, _ = upstream.Write(expected[64*1024:])
				}()
				return client, nil
			}
			client := budgetProxyClient(t, owner, tc.budget)
			response, err := client.Get("http://service.example:8080/bootstrap.js")
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			body, readErr := io.ReadAll(response.Body)
			if tc.complete {
				if readErr != nil || !bytes.Equal(body, expected) {
					t.Fatalf("truncated permitted download: bytes=%d err=%v", len(body), readErr)
				}
			} else if readErr == nil || len(body) >= len(expected) {
				t.Fatalf("old write bound did not reproduce truncation: bytes=%d err=%v", len(body), readErr)
			}
		})
	}
}

func TestHTTPDownloadKeepsIndependentLimits(t *testing.T) {
	server := newProxyHTTPServer(nil)
	if server.ReadHeaderTimeout != 2*time.Second || server.ReadTimeout != 10*time.Second || server.WriteTimeout != 120*time.Second || server.IdleTimeout != 30*time.Second || server.MaxHeaderBytes != 16384 {
		t.Fatal("download fix changed independent limits or removed finite response bound")
	}
}

func TestHTTPStreamingStopsOnAuthorityExpiryRevocationOrClientCancel(t *testing.T) {
	for _, mode := range []string{"expiry", "revoke", "client-cancel"} {
		t.Run(mode, func(t *testing.T) {
			policy := testPolicy()
			if mode == "expiry" {
				policy.Binding.ExpiresAt = time.Now().Add(500 * time.Millisecond).UnixMilli()
			}
			owner := fixtureEngine(t, policy)
			written := make(chan struct{})
			exited := make(chan struct{})
			var sent atomic.Int64
			owner.dial = func(context.Context, string, string) (net.Conn, error) {
				client, upstream := net.Pipe()
				go func() {
					defer close(exited)
					defer upstream.Close()
					if _, err := http.ReadRequest(bufio.NewReader(upstream)); err != nil {
						return
					}
					if _, err := io.WriteString(upstream, "HTTP/1.1 200 OK\r\nContent-Length: 99999999\r\n\r\n"); err != nil {
						return
					}
					chunk := bytes.Repeat([]byte("x"), 8192)
					if _, err := upstream.Write(chunk); err != nil {
						return
					}
					close(written)
					for {
						time.Sleep(10 * time.Millisecond)
						n, err := upstream.Write(chunk)
						sent.Add(int64(n))
						if err != nil {
							return
						}
					}
				}()
				return client, nil
			}
			client := budgetProxyClient(t, owner, httpResponseBudget)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			req, _ := http.NewRequestWithContext(ctx, http.MethodGet, "http://service.example:8080/bootstrap.js", nil)
			response, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			<-written
			completed := make(chan error, 1)
			go func() { _, err := io.Copy(io.Discard, response.Body); completed <- err }()
			switch mode {
			case "revoke":
				policy.Binding.Revision = "1"
				policy.Grants = nil
				if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
					t.Fatal(err)
				}
			case "client-cancel":
				cancel()
			}
			select {
			case err := <-completed:
				if err == nil {
					t.Fatal("partial stream reported success")
				}
			case <-time.After(2 * time.Second):
				t.Fatal("stream survived lifecycle termination")
			}
			select {
			case <-exited:
			case <-time.After(time.Second):
				t.Fatal("upstream survived termination")
			}
		})
	}
}
