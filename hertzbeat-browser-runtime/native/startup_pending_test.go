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
	"reflect"
	"testing"
	"time"
)

func TestStartupPendingCutoverClearsPreauthority(t *testing.T) {
	policy := testPolicy()
	policy.Grants = []Grant{}
	owner := fixtureEngine(t, policy)
	previous := owner.current
	previous.record(previous.inspect("http://127.0.0.1:1"))
	previous.record(previous.inspect("http://pending.example:8080"))
	if len(startupPendingSnapshot(owner)) != 2 {
		t.Fatal("preauthority observations were not recorded")
	}

	policy.Binding.Revision = "1"
	policy.Grants = testPolicy().Grants
	next, err := owner.apply(policy, "127.0.0.1:5300", "0")
	if err != nil {
		t.Fatal(err)
	}
	if pending := startupPendingSnapshot(owner); len(pending) != 0 {
		t.Fatalf("first authority inherited %d preauthority observations", len(pending))
	}
	if next.generation == previous.generation || !reflect.DeepEqual(next.policy.Grants, policy.Grants) {
		t.Fatal("cutover changed epoch or grants semantics")
	}
}

func TestStartupPendingCutoverAllowsNewObservationAndFencesOldEpoch(t *testing.T) {
	policy := testPolicy()
	policy.Grants = []Grant{}
	owner := fixtureEngine(t, policy)
	previous := owner.current
	origin := "http://pending.example:8080"
	old := previous.inspect(origin)
	previous.record(old)

	policy.Binding.Revision = "1"
	next, err := owner.apply(policy, "127.0.0.1:5300", "0")
	if err != nil {
		t.Fatal(err)
	}
	previous.record(old)
	if pending := startupPendingSnapshot(owner); len(pending) != 0 {
		t.Fatal("late old-epoch observation survived cutover")
	}

	current := next.inspect(origin)
	next.record(current)
	pending := startupPendingSnapshot(owner)
	if len(pending) != 1 || pending[0].IntentID != current.IntentID || current.IntentID == old.IntentID ||
		pending[0].Generation != next.generation || pending[0].ObservedAt != current.ObservedAt {
		t.Fatal("same-origin observation after admission was hidden or reused startup identity")
	}
}

func TestStartupPendingCutoverRetainsAuthorizedOrLaterObservations(t *testing.T) {
	for _, scenario := range []string{"initial-nonempty", "later-addition", "later-revoke-to-empty", "later-empty-to-empty"} {
		t.Run(scenario, func(t *testing.T) {
			policy := testPolicy()
			owner := fixtureEngine(t, policy)
			expected := "0"
			if scenario != "initial-nonempty" {
				policy.Binding.Revision = "1"
				if scenario == "later-empty-to-empty" {
					policy.Grants = []Grant{}
				}
				if _, err := owner.apply(policy, "127.0.0.1:5300", "0"); err != nil {
					t.Fatal(err)
				}
				expected = "1"
			}
			observed := owner.current.inspect("http://pending.example:8080")
			owner.current.record(observed)
			if expected == "0" {
				policy.Binding.Revision = "1"
			} else {
				policy.Binding.Revision = "2"
			}
			if scenario == "later-revoke-to-empty" {
				policy.Grants = []Grant{}
			}
			if scenario == "later-addition" {
				policy.Grants = append(policy.Grants, Grant{Origin: "https://cdn.example:443", Addresses: []string{"1.1.1.1"}})
			}
			next, err := owner.apply(policy, "127.0.0.1:5300", expected)
			if err != nil {
				t.Fatal(err)
			}
			observed.Generation = next.generation
			if pending := startupPendingSnapshot(owner); !reflect.DeepEqual(pending, []PendingTarget{observed}) {
				t.Fatal("non-startup observation was lost or metadata changed beyond epoch rebasing")
			}
		})
	}
}

func TestStartupPendingLaterApplyStillPrunesGrantedAndExpired(t *testing.T) {
	policy := testPolicy()
	owner := fixtureEngine(t, policy)
	previous := owner.current
	granted := previous.inspect(policy.Grants[0].Origin)
	previous.record(granted)
	expired := previous.inspect("http://expired.example:8080")
	expired.ExpiresAt = time.Now().Add(-time.Second).UnixMilli()
	previous.record(expired)
	retained := previous.inspect("http://pending.example:8080")
	previous.record(retained)
	policy.Binding.Revision = "1"
	next, err := owner.apply(policy, "127.0.0.1:5300", "0")
	if err != nil {
		t.Fatal(err)
	}
	retained.Generation = next.generation
	if pending := startupPendingSnapshot(owner); !reflect.DeepEqual(pending, []PendingTarget{retained}) {
		t.Fatal("ordinary granted/expired pending pruning changed")
	}
}

func TestStartupPendingRejectedApplyPreservesQueueAndEpoch(t *testing.T) {
	for _, scenario := range []string{"expected-revision", "skipped-revision", "principal", "workspace", "rootFlowId",
		"targetId", "collectorZone", "browserSessionId", "expiry-extension", "expired", "protected-removal", "protected-grant"} {
		t.Run(scenario, func(t *testing.T) {
			policy := testPolicy()
			policy.Grants = []Grant{}
			owner := fixtureEngine(t, policy)
			previous := owner.current
			previous.record(previous.inspect("http://pending.example:8080"))
			before := startupPendingSnapshot(owner)
			expected := "0"
			policy.Binding.Revision = "1"
			switch scenario {
			case "expected-revision":
				expected = "1"
			case "skipped-revision":
				policy.Binding.Revision = "2"
			case "principal":
				policy.Binding.Principal = "other"
			case "workspace":
				policy.Binding.Workspace = "other"
			case "rootFlowId":
				policy.Binding.RootFlowID = "other"
			case "targetId":
				policy.Binding.TargetID = "other"
			case "collectorZone":
				policy.Binding.CollectorZone = "other"
			case "browserSessionId":
				policy.Binding.BrowserSessionID = "other"
			case "expiry-extension":
				policy.Binding.ExpiresAt++
			case "expired":
				policy.Binding.ExpiresAt = time.Now().Add(-time.Second).UnixMilli()
			case "protected-removal":
				policy.ProtectedAddresses = []string{}
			case "protected-grant":
				policy.Grants = []Grant{{Origin: "http://protected.example:8080", Addresses: []string{policy.ProtectedAddresses[0]}, Private: true}}
			}
			if _, err := owner.apply(policy, "127.0.0.1:5300", expected); err == nil {
				t.Fatal("invalid startup apply was accepted")
			}
			owner.mu.Lock()
			unchanged := owner.current == previous && reflect.DeepEqual(owner.pending, before) && previous.ctx.Err() == nil
			owner.mu.Unlock()
			if !unchanged {
				t.Fatal("rejected apply changed queue, owner or epoch")
			}
		})
	}
}

func TestPendingQueueReusesExpiredSlots(t *testing.T) {
	owner := fixtureEngine(t, testPolicy())
	active := owner.current
	target := active.inspect("http://pending.example:8080")
	owner.mu.Lock()
	owner.pending = make([]PendingTarget, 32)
	owner.pending[0] = target
	owner.mu.Unlock()

	next := target
	next.Origin = "http://next.example:8080"
	active.record(next)
	active.record(next)
	if got := startupPendingSnapshot(owner); !reflect.DeepEqual(got, []PendingTarget{target, next}) {
		t.Fatalf("expected the two live observations in order, got %d entries", len(got))
	}
}

func startupPendingSnapshot(owner *engine) []PendingTarget {
	owner.mu.Lock()
	defer owner.mu.Unlock()
	return append([]PendingTarget{}, owner.pending...)
}
