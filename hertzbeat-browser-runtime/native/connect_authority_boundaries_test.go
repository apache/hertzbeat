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
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestCONNECTAuthorityNeverWidensAbsoluteHTTPAuthorization(t *testing.T) {
	policy := testPolicy()
	policy.Grants[0].Origin = "https://service.example:8080"
	owner := fixtureEngine(t, policy)
	var calls atomic.Int32
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		calls.Add(1)
		return nil, errDenied
	}
	response := httptest.NewRecorder()
	owner.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "http://service.example:8080/fixture", nil))
	if response.Code != 403 || calls.Load() != 0 {
		t.Fatal("HTTPS transport authority authorized an absolute HTTP request")
	}
}

func TestCONNECTAuthorityDNSDriftCannotBorrowNewSchemePrivatePin(t *testing.T) {
	for _, firstScheme := range []string{"http", "https"} {
		t.Run(firstScheme, func(t *testing.T) {
			policy := testPolicy()
			policy.Grants[0].Origin = firstScheme + "://service.example:8443"
			owner := fixtureEngine(t, policy)
			first := authorityObservedEcho(t)
			var calls atomic.Int32
			owner.dial = func(_ context.Context, _, endpoint string) (net.Conn, error) {
				calls.Add(1)
				if endpoint != "10.23.1.2:8443" {
					t.Errorf("another scheme's private address reached numeric dial: %s", endpoint)
				}
				return first, nil
			}
			connection, reader, status := authorityConnect(t, owner, "service.example:8443")
			if status != 200 {
				t.Fatal("initial logical grant failed")
			}
			fallbackCheckEcho(t, connection, reader)
			owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
				return []net.IP{net.ParseIP("10.24.1.2")}, nil
			}
			_, _, status = authorityConnect(t, owner, "service.example:8443")
			if status != 403 || calls.Load() != 1 {
				t.Fatal("DNS drift reached a new pin before the native policy update")
			}
			nextScheme := "http"
			if firstScheme == "http" {
				nextScheme = "https"
			}
			policy.Binding.Revision = "1"
			policy.Grants = append(policy.Grants, Grant{Origin: nextScheme + "://service.example:8443", Addresses: []string{"10.24.1.2"}, Private: true})
			if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
				t.Fatal(err)
			}
			select {
			case <-first.closed:
			default:
				t.Fatal("old transport survived the new logical scheme/private pin")
			}
			_, _, status = authorityConnect(t, owner, "service.example:8443")
			if status != 403 || calls.Load() != 1 {
				t.Fatal("pre-existing logical permission borrowed the other scheme private pin")
			}
		})
	}
}

func TestCONNECTAuthorityKeepsServeHTTPDNSSnapshotAcrossSmokeResolution(t *testing.T) {
	policy := testPolicy()
	policy.Grants = []Grant{
		{Origin: "http://service.example:8443", Addresses: []string{"10.23.1.2", "10.24.1.2"}, Private: true},
		{Origin: "https://service.example:8443", Addresses: []string{"10.23.1.2", "10.24.1.2"}, Private: true},
	}
	owner := fixtureEngine(t, policy)
	var lookups, calls atomic.Int32
	owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
		address := "10.23.1.2"
		if lookups.Add(1) > 1 {
			address = "10.24.1.2"
		}
		return []net.IP{net.ParseIP(address)}, nil
	}
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		calls.Add(1)
		return nil, errDenied
	}
	_, _, status := authorityConnect(t, owner, "service.example:8443")
	if status < 400 || lookups.Load() != 2 || calls.Load() != 0 {
		t.Fatalf("later DNS answer escaped the first validated snapshot: status=%d lookups=%d calls=%d", status, lookups.Load(), calls.Load())
	}
}

func TestCONNECTAuthorityChangedSetCancelsRacingDialBeforeACK(t *testing.T) {
	for _, late := range []bool{false, true} {
		t.Run(map[bool]string{false: "error", true: "late-connection"}[late], func(t *testing.T) {
			policy := testPolicy()
			policy.Grants[0].Origin = "https://service.example:8443"
			owner := fixtureEngine(t, policy)
			started, returned := make(chan struct{}), make(chan struct{})
			connection := fallbackObservable(t)
			var attempts atomic.Int32
			owner.dial = func(ctx context.Context, _, _ string) (net.Conn, error) {
				attempts.Add(1)
				close(started)
				<-ctx.Done()
				defer close(returned)
				if late {
					return connection, nil
				}
				return nil, ctx.Err()
			}
			done := fallbackPendingConnect(t, owner, context.Background())
			select {
			case <-started:
			case <-time.After(time.Second):
				t.Fatal("controlled native dial did not start")
			}
			policy.Binding.Revision = "1"
			policy.Grants = append(policy.Grants, Grant{Origin: "http://service.example:8443", Addresses: []string{"10.23.1.2"}, Private: true})
			if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
				t.Fatal(err)
			}
			select {
			case <-returned:
			default:
				t.Fatal("apply ACK preceded old dial settlement")
			}
			if late {
				select {
				case <-connection.closed:
				default:
					t.Fatal("late old-authority socket escaped cancellation")
				}
			}
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Fatal("old CONNECT request did not settle")
			}
			if attempts.Load() != 1 {
				t.Fatal("old dial continued to another authority candidate")
			}
		})
	}
}

func TestCONNECTAuthorityRootExpiryClosesRetainedTransport(t *testing.T) {
	policy := testPolicy()
	policy.Grants[0].Origin = "https://service.example:8443"
	owner := fixtureEngine(t, policy)
	connection := authorityObservedEcho(t)
	owner.dial = func(context.Context, string, string) (net.Conn, error) { return connection, nil }
	_, _, status := authorityConnect(t, owner, "service.example:8443")
	if status != 200 {
		t.Fatal("initial transport failed")
	}
	policy.Binding.Revision = "1"
	policy.Binding.ExpiresAt = time.Now().Add(100 * time.Millisecond).UnixMilli()
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-connection.closed:
	case <-time.After(time.Second):
		t.Fatal("retained transport outlived the shortened owner deadline")
	}
}

func TestCONNECTAuthorityMutationRetainsOtherEstablishedAuthority(t *testing.T) {
	policy := testPolicy()
	policy.Grants[0].Origin = "https://service.example:8443"
	policy.Grants = append(policy.Grants, Grant{Origin: "https://other.example:8443", Addresses: []string{"10.23.1.2"}, Private: true})
	owner := fixtureEngine(t, policy)
	connections := []*fallbackObservedConn{authorityObservedEcho(t), authorityObservedEcho(t)}
	var calls atomic.Int32
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		return connections[int(calls.Add(1))-1], nil
	}
	_, _, status := authorityConnect(t, owner, "service.example:8443")
	if status != 200 {
		t.Fatal("first authority did not connect")
	}
	other, reader, status := authorityConnect(t, owner, "other.example:8443")
	if status != 200 {
		t.Fatal("second authority did not connect")
	}
	policy.Binding.Revision = "1"
	policy.Grants = append(policy.Grants, Grant{Origin: "http://service.example:8443", Addresses: []string{"10.23.1.2"}, Private: true})
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-connections[0].closed:
	default:
		t.Fatal("changed authority retained its old connection")
	}
	select {
	case <-connections[1].closed:
		t.Fatal("authority signature included an unrelated global revision")
	default:
	}
	fallbackCheckEcho(t, other, reader)
}

func TestCONNECTAuthorityPendingPruneRequiresCompleteApprovedSnapshot(t *testing.T) {
	for _, mode := range []string{"matching", "different-addresses", "extra-address", "different-class", "bad-fingerprint", "unresolved", "hard-deny", "other-authority", "conflicting-grants"} {
		t.Run(mode, func(t *testing.T) {
			policy := testPolicy()
			owner := fixtureEngine(t, policy)
			var lookups atomic.Int32
			owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
				lookups.Add(1)
				return []net.IP{net.ParseIP("10.23.1.2")}, nil
			}
			_, _, status := authorityConnect(t, owner, "service.example:8443")
			if status != 403 {
				t.Fatal("unknown CONNECT unexpectedly succeeded")
			}
			owner.mu.Lock()
			target := &owner.pending[0]
			switch mode {
			case "different-class":
				target.Private = false
			case "bad-fingerprint":
				target.AddressSetFingerprint = "invalid"
			case "unresolved":
				target.Eligibility = "UNRESOLVED"
			case "hard-deny":
				target.Eligibility = "HARD_DENY"
			}
			id := target.IntentID
			owner.mu.Unlock()
			grant := Grant{Origin: "http://service.example:8443", Addresses: []string{"10.23.1.2"}, Private: true}
			switch mode {
			case "different-addresses":
				grant.Addresses = []string{"10.24.1.2"}
			case "extra-address":
				grant.Addresses = []string{"10.23.1.2", "10.24.1.2"}
			case "other-authority":
				grant.Origin = "http://service.example:8444"
			}
			policy.Grants = append(policy.Grants, grant)
			if mode == "conflicting-grants" {
				policy.Grants = append(policy.Grants, Grant{Origin: "https://service.example:8443", Addresses: []string{"10.24.1.2"}, Private: true})
			}
			policy.Binding.Revision = "1"
			next, err := owner.apply(policy, "127.0.0.1:5300", "0")
			if err != nil {
				t.Fatal(err)
			}
			pending := startupPendingSnapshot(owner)
			if lookups.Load() != 1 {
				t.Fatal("pending pruning performed additional DNS or network I/O")
			}
			if mode == "matching" {
				if len(pending) != 0 {
					t.Fatal("approved exact transport snapshot left a scheme alias")
				}
			} else if len(pending) != 1 || pending[0].IntentID != id || pending[0].Generation != next.generation {
				t.Fatal("unmatched or unsafe transport pending was hidden/replaced")
			}
		})
	}
}

func TestCONNECTAuthorityPendingRejectedOwnerAndLateEpochPreserveIdentity(t *testing.T) {
	policy := testPolicy()
	owner := fixtureEngine(t, policy)
	previous := owner.current
	_, _, status := authorityConnect(t, owner, "service.example:8443")
	if status != 403 {
		t.Fatal("unknown transport succeeded")
	}
	before := startupPendingSnapshot(owner)
	wrong := policy
	wrong.Binding.Revision, wrong.Binding.Principal = "1", "different-owner"
	wrong.Grants = append(slices.Clone(policy.Grants), Grant{Origin: "http://service.example:8443", Addresses: []string{"10.23.1.2"}, Private: true})
	if _, err := owner.apply(wrong, "127.0.0.1:5300", "0"); err == nil || !reflect.DeepEqual(before, startupPendingSnapshot(owner)) {
		t.Fatal("rejected owner mutated pending")
	}
	policy.Binding.Revision = "1"
	policy.Grants = wrong.Grants
	next, err := owner.apply(policy, "127.0.0.1:5300", "0")
	if err != nil {
		t.Fatal(err)
	}
	previous.record(before[0])
	if len(startupPendingSnapshot(owner)) != 0 {
		t.Fatal("late old epoch restored consumed transport metadata")
	}
	current := next.inspect("https://service.example:8443")
	current.transport = "service.example:8443"
	current.Addresses, current.AddressSetFingerprint = []string{"10.24.1.2"}, addressFingerprint([]string{"10.24.1.2"})
	next.record(current)
	pending := startupPendingSnapshot(owner)
	if len(pending) != 1 || pending[0].IntentID != current.IntentID || pending[0].IntentID == before[0].IntentID {
		t.Fatal("new same-origin observation was hidden by a consumed identity")
	}
	encoded, _ := json.Marshal(pending[0])
	var fields map[string]any
	_ = json.Unmarshal(encoded, &fields)
	if len(fields) != 14 || fields["transport"] != nil {
		t.Fatal("internal transport provenance changed the private wire")
	}
}

func TestCONNECTAuthorityNeverHidesRealHTTPDNSDriftPending(t *testing.T) {
	policy := testPolicy()
	owner := fixtureEngine(t, policy)
	owner.lookup = func(context.Context, string, *net.Resolver) ([]net.IP, error) {
		return []net.IP{net.ParseIP("10.24.1.2")}, nil
	}
	var calls atomic.Int32
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		calls.Add(1)
		return nil, errDenied
	}
	response := httptest.NewRecorder()
	owner.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "http://service.example:8080/fixture", nil))
	_, _, status := authorityConnect(t, owner, "service.example:8080")
	before := startupPendingSnapshot(owner)
	if response.Code != 403 || status != 403 || len(before) != 2 || calls.Load() != 0 {
		t.Fatal("real HTTP and raw transport DNS drift were not independently denied")
	}
	policy.Binding.Revision = "1"
	policy.Grants = append(policy.Grants, Grant{Origin: "https://other.example:443", Addresses: []string{"1.1.1.1"}})
	next, err := owner.apply(policy, "127.0.0.1:5300", "0")
	if err != nil {
		t.Fatal(err)
	}
	for index := range before {
		before[index].Generation = next.generation
	}
	if !reflect.DeepEqual(before, startupPendingSnapshot(owner)) {
		t.Fatal("an unchanged logical grant hid a post-admission changed-IP observation")
	}
	policy.Binding.Revision, policy.Grants[0].Addresses = "2", []string{"10.24.1.2"}
	if _, err := owner.apply(policy, "127.0.0.1:5300", "1"); err != nil {
		t.Fatal(err)
	}
	if len(startupPendingSnapshot(owner)) != 0 || calls.Load() != 0 {
		t.Fatal("explicit matching update did not consume both snapshots without dialing")
	}
}

func TestCONNECTAuthorityUncooperativeDialCannotReceiveSuccessfulACK(t *testing.T) {
	policy := testPolicy()
	policy.Grants[0].Origin = "https://service.example:8443"
	owner := fixtureEngine(t, policy)
	started, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	releaseDial := func() { once.Do(func() { close(release) }) }
	late := fallbackObservable(t)
	owner.dial = func(context.Context, string, string) (net.Conn, error) {
		close(started)
		<-release
		return late, nil
	}
	done := fallbackPendingConnect(t, owner, context.Background())
	t.Cleanup(func() {
		releaseDial()
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Error("released noncooperative dial did not settle")
		}
	})
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("controlled native dial did not start")
	}
	policy.Binding.Revision = "1"
	policy.Grants = append(policy.Grants, Grant{Origin: "http://service.example:8443", Addresses: []string{"10.23.1.2"}, Private: true})
	if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err == nil || err.Error() != "TARGET_REVOKE_UNCONFIRMED" {
		t.Fatal("noncooperative old dial received a successful policy ACK")
	}
	owner.mu.Lock()
	closed := owner.closed && owner.current == nil
	owner.mu.Unlock()
	if !closed {
		t.Fatal("unconfirmed revocation did not close the entire owner")
	}
	releaseDial()
	select {
	case <-late.closed:
	case <-time.After(time.Second):
		t.Fatal("late unconfirmed old socket was not closed")
	}
}

func TestCONNECTAuthorityConcurrentOldRecordCannotReviveConsumedSnapshot(t *testing.T) {
	policy := testPolicy()
	owner := fixtureEngine(t, policy)
	previous := owner.current
	_, _, status := authorityConnect(t, owner, "service.example:8443")
	if status != 403 {
		t.Fatal("unknown CONNECT succeeded")
	}
	old := startupPendingSnapshot(owner)[0]
	start, recorded := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(recorded)
		<-start
		for range 128 {
			previous.record(old)
		}
	}()
	policy.Binding.Revision = "1"
	policy.Grants = append(policy.Grants, Grant{Origin: "http://service.example:8443", Addresses: []string{"10.23.1.2"}, Private: true})
	close(start)
	next, err := owner.apply(policy, "127.0.0.1:5300", "0")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-recorded:
	case <-time.After(time.Second):
		t.Fatal("concurrent old observation did not settle")
	}
	if len(startupPendingSnapshot(owner)) != 0 {
		t.Fatal("old record racing with apply survived the locked cutover")
	}
	fresh := next.inspect(old.Origin)
	fresh.Addresses, fresh.AddressSetFingerprint = []string{"10.24.1.2"}, addressFingerprint([]string{"10.24.1.2"})
	fresh.transport = old.transport
	next.record(fresh)
	previous.record(old)
	if pending := startupPendingSnapshot(owner); len(pending) != 1 || pending[0].IntentID != fresh.IntentID {
		t.Fatal("a stale record replaced the new same-origin observation")
	}
}
