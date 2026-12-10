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
	"slices"
	"strconv"
	"sync/atomic"
	"testing"
	"time"
)

func authorityConnect(t *testing.T, owner *engine, authority string) (net.Conn, *bufio.Reader, int) {
	t.Helper()
	proxy := httptest.NewServer(owner)
	t.Cleanup(proxy.Close)
	connection, err := net.Dial("tcp", proxy.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	_ = connection.SetDeadline(time.Now().Add(2 * time.Second))
	_, err = io.WriteString(connection, "CONNECT "+authority+" HTTP/1.1\r\nHost: "+authority+"\r\n\r\n")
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

func authorityObservedEcho(t *testing.T) *fallbackObservedConn {
	t.Helper()
	connection := &fallbackObservedConn{Conn: fallbackEcho(t), closed: make(chan struct{})}
	t.Cleanup(func() { _ = connection.Close() })
	return connection
}

func TestCONNECTAuthorityMatchesExplicitLogicalGrantsWithoutGuessingScheme(t *testing.T) {
	for _, origin := range []string{"http://service.example:80", "https://service.example:80", "http://service.example:8443", "https://service.example:8443"} {
		t.Run(origin, func(t *testing.T) {
			policy := testPolicy()
			policy.Grants[0].Origin = origin
			owner := fixtureEngine(t, policy)
			var calls atomic.Int32
			_, target, _ := canonicalOrigin(origin)
			owner.dial = func(_ context.Context, network, endpoint string) (net.Conn, error) {
				calls.Add(1)
				if network != "tcp" || endpoint != net.JoinHostPort("10.23.1.2", strconv.Itoa(target.Port)) {
					t.Errorf("transport escaped exact numeric authority: %s %s", network, endpoint)
				}
				return fallbackEcho(t), nil
			}
			connection, reader, status := authorityConnect(t, owner, target.String())
			if status != 200 || calls.Load() != 1 {
				t.Fatalf("explicit logical grant failed CONNECT: %s status=%d calls=%d", origin, status, calls.Load())
			}
			fallbackCheckEcho(t, connection, reader)
			if len(owner.current.policy.Grants) != 1 || owner.current.policy.Grants[0].Origin != origin {
				t.Fatal("CONNECT invented or upgraded a logical origin")
			}
		})
	}
}

func TestCONNECTAuthorityRejectsDifferentSchemePinsInsteadOfUnion(t *testing.T) {
	for _, mode := range []string{"identical", "different", "overlapping", "public-private"} {
		t.Run(mode, func(t *testing.T) {
			policy := testPolicy()
			policy.Grants[0].Origin = "https://service.example:8443"
			other := Grant{Origin: "http://service.example:8443", Addresses: slices.Clone(policy.Grants[0].Addresses), Private: true}
			if mode == "different" {
				other.Addresses = []string{"10.24.1.2"}
			} else if mode == "overlapping" {
				other.Addresses = []string{"10.23.1.2", "10.24.1.2"}
			} else if mode == "public-private" {
				other.Addresses, other.Private = []string{"1.1.1.1"}, false
			}
			policy.Grants = append(policy.Grants, other)
			owner := fixtureEngine(t, policy)
			var calls atomic.Int32
			owner.dial = func(context.Context, string, string) (net.Conn, error) {
				calls.Add(1)
				return fallbackEcho(t), nil
			}
			_, _, status := authorityConnect(t, owner, "service.example:8443")
			if mode != "identical" && (status != 403 || calls.Load() != 0) || mode == "identical" && (status != 200 || calls.Load() != 1) {
				t.Fatalf("ambiguous CONNECT pins were selected/combined: status=%d calls=%d", status, calls.Load())
			}
		})
	}
}

func TestCONNECTAuthorityMutationClosesAllItsConnectionsBeforeACK(t *testing.T) {
	for _, mode := range []string{"new-scheme-identical", "new-scheme-different", "pin-expansion", "private-to-public", "remove-scheme", "explicit-other-scheme-revoke", "unrelated-authority", "reorder-same-authority"} {
		t.Run(mode, func(t *testing.T) {
			policy := testPolicy()
			policy.Grants[0].Origin = "https://service.example:8443"
			other := Grant{Origin: "http://service.example:8443", Addresses: []string{"10.23.1.2"}, Private: true}
			if mode == "remove-scheme" || mode == "explicit-other-scheme-revoke" || mode == "reorder-same-authority" {
				policy.Grants = append(policy.Grants, other)
			}
			owner := fixtureEngine(t, policy)
			connections := []*fallbackObservedConn{authorityObservedEcho(t), authorityObservedEcho(t)}
			var calls atomic.Int32
			owner.dial = func(context.Context, string, string) (net.Conn, error) {
				return connections[int(calls.Add(1))-1], nil
			}
			for range 2 {
				connection, reader, status := authorityConnect(t, owner, "service.example:8443")
				if status != 200 {
					t.Fatal("initial tunnel failed")
				}
				fallbackCheckEcho(t, connection, reader)
			}
			var revoke []string
			switch mode {
			case "new-scheme-identical", "new-scheme-different":
				if mode == "new-scheme-different" {
					other.Addresses = []string{"10.24.1.2"}
				}
				policy.Grants = append(policy.Grants, other)
			case "pin-expansion":
				policy.Grants[0].Addresses = []string{"1.1.1.1", "10.23.1.2"}
			case "private-to-public":
				policy.Grants[0].Addresses, policy.Grants[0].Private = []string{"1.1.1.1"}, false
			case "remove-scheme":
				policy.Grants = policy.Grants[:1]
			case "explicit-other-scheme-revoke":
				revoke = []string{other.Origin}
			case "unrelated-authority":
				policy.Grants = append(policy.Grants, Grant{Origin: "https://other.example:443", Addresses: []string{"1.1.1.1"}})
			case "reorder-same-authority":
				policy.Grants[0], policy.Grants[1] = policy.Grants[1], policy.Grants[0]
			}
			policy.Binding.Revision = "1"
			if _, err := owner.apply(policy, "127.0.0.1:5300", "0", revoke...); err != nil {
				t.Fatal(err)
			}
			for _, connection := range connections {
				retained := mode == "unrelated-authority" || mode == "reorder-same-authority"
				select {
				case <-connection.closed:
					if retained {
						t.Fatal("unrelated authority interrupted the tunnel")
					}
				default:
					if !retained {
						t.Fatal("same-authority grant mutation left an old tunnel after ACK")
					}
				}
			}
		})
	}
}

func TestCONNECTAuthorityPendingAliasNeverConflatesLogicalPending(t *testing.T) {
	policy := testPolicy()
	owner := fixtureEngine(t, policy)
	previous := owner.current
	_, _, status := authorityConnect(t, owner, "service.example:8443")
	if status != 403 || len(startupPendingSnapshot(owner)) != 1 {
		t.Fatal("unknown CONNECT did not leave a bounded failed transport observation")
	}
	pure := startupPendingSnapshot(owner)[0]
	logical := previous.inspect(pure.Origin)
	previous.record(logical)
	if len(startupPendingSnapshot(owner)) != 2 {
		t.Fatal("pure CONNECT was deduplicated with a logical observation")
	}
	policy.Binding.Revision = "1"
	policy.Grants = append(policy.Grants, Grant{Origin: "http://service.example:8443", Addresses: []string{"10.23.1.2"}, Private: true})
	next, err := owner.apply(policy, "127.0.0.1:5300", "0")
	if err != nil {
		t.Fatal(err)
	}
	pending := startupPendingSnapshot(owner)
	if len(pending) != 1 || pending[0].IntentID != logical.IntentID || pending[0].Generation != next.generation {
		t.Fatal("authority grant left a phantom HTTPS intent or hid distinct logical pending")
	}
	previous.record(pure)
	if len(startupPendingSnapshot(owner)) != 1 {
		t.Fatal("late old epoch revived cleared transport pending")
	}
	owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
		return []net.IP{net.ParseIP("10.24.1.2")}, nil
	}
	_, _, status = authorityConnect(t, owner, "service.example:8443")
	pending = startupPendingSnapshot(owner)
	if status != 403 || len(pending) != 2 || pending[1].IntentID == pure.IntentID || pending[1].Generation != next.generation {
		t.Fatal("new post-admission DNS drift observation was hidden")
	}
}
