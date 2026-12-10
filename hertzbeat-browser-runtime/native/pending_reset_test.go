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
	"encoding/json"
	"reflect"
	"slices"
	"strconv"
	"testing"
	"time"
)

func resetCommand(t *testing.T, engine *engine, policy Policy, lifecycle any) map[string]any {
	t.Helper()
	input := map[string]any{"id": "reset-test", "type": "apply", "policy": policy,
		"resolverAddress": "127.0.0.1:5300", "expectedRevision": engine.current.policy.Binding.Revision}
	if lifecycle != nil {
		input["pendingReset"] = lifecycle
	}
	encoded, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	var command command
	if json.Unmarshal(encoded, &command) != nil {
		t.Fatal("invalid fixture")
	}
	return engine.execute(command)
}

func pendingRow(engine *engine, origin string) PendingTarget {
	row := engine.current.inspect(origin)
	engine.current.record(row)
	return row
}

func TestAcknowledgedResetRetiresOnlyPrecedingPendingInterval(t *testing.T) {
	engine := resetFixtureEngine(t)
	policy := engine.current.policy
	before := pendingRow(engine, "http://127.0.0.1:2")
	policy.Binding.Revision = "2"
	policy.Grants = []Grant{}
	armed := resetCommand(t, engine, policy, map[string]any{"phase": "ARM", "generation": engine.current.generation})
	if armed["error"] != nil || len(engine.pending) != 1 || engine.pending[0].IntentID != before.IntentID {
		t.Fatal("ARM must preserve existing failures")
	}
	pendingRow(engine, "http://127.0.0.1:3")
	resetGeneration := engine.current.generation
	policy.Binding.Revision = "3"
	policy.Grants = testPolicy().Grants
	consumed := resetCommand(t, engine, policy, map[string]any{"phase": "CUTOVER", "generation": resetGeneration})
	if consumed["error"] != nil {
		t.Fatal(consumed["error"])
	}
	if len(engine.pending) != 0 {
		t.Fatalf("pre-reset and deny-empty failures survived acknowledged fresh cutover: %d", len(engine.pending))
	}
	if armed["pendingReset"] == nil || consumed["pendingReset"] == nil {
		t.Fatal("missing typed lifecycle ACK")
	}
	pendingRow(engine, "http://127.0.0.1:4")
	policy.Binding.Revision = "4"
	policy.Grants = []Grant{}
	if resetCommand(t, engine, policy, nil)["error"] != nil || len(engine.pending) != 1 {
		t.Fatal("ordinary empty update discarded fresh failure")
	}
}

func resetFixtureEngine(t *testing.T) *engine {
	t.Helper()
	policy := testPolicy()
	policy.Grants = []Grant{}
	engine := fixtureEngine(t, policy)
	policy.Binding.Revision = "1"
	policy.Grants = testPolicy().Grants
	if _, err := engine.apply(policy, "127.0.0.1:5300", "0"); err != nil {
		t.Fatal(err)
	}
	return engine
}

func armPendingReset(t *testing.T, engine *engine) *epoch {
	t.Helper()
	policy := engine.current.policy
	number, _ := revision(policy.Binding.Revision)
	policy.Binding.Revision = strconv.FormatUint(number+1, 10)
	policy.Grants = []Grant{}
	if reply := resetCommand(t, engine, policy, map[string]any{"phase": "ARM", "generation": engine.current.generation}); reply["error"] != nil {
		t.Fatal(reply["error"])
	}
	return engine.current
}

func TestPendingResetInvalidTransitionsLeaveEpochQueueAndTicket(t *testing.T) {
	for _, scenario := range []string{"no-ticket", "arm-nonempty", "wrong-generation", "wrong-revision", "wrong-owner", "expired", "extended-deadline", "protected-change", "dns-change", "null", "missing-generation", "extra-field", "wrong-field-case", "bad-phase"} {
		t.Run(scenario, func(t *testing.T) {
			engine := resetFixtureEngine(t)
			if scenario != "no-ticket" && scenario != "arm-nonempty" {
				armPendingReset(t, engine)
			}
			pendingRow(engine, "http://127.0.0.1:2")
			before, ticket, rows := engine.current, engine.pendingReset, startupPendingSnapshot(engine)
			policy := before.policy
			number, _ := revision(policy.Binding.Revision)
			policy.Binding.Revision = strconv.FormatUint(number+1, 10)
			lifecycle := map[string]any{"phase": "CUTOVER", "generation": before.generation}
			expected := before.policy.Binding.Revision
			var raw any = lifecycle
			switch scenario {
			case "arm-nonempty":
				lifecycle["phase"] = "ARM"
			case "wrong-generation":
				lifecycle["generation"] = newID()
			case "wrong-revision":
				expected = "999"
			case "wrong-owner":
				policy.Binding.Workspace = "other"
			case "expired":
				policy.Binding.ExpiresAt = time.Now().Add(-time.Second).UnixMilli()
			case "extended-deadline":
				policy.Binding.ExpiresAt++
			case "protected-change":
				policy.ProtectedAddresses = append(slices.Clone(policy.ProtectedAddresses), "10.254.254.253")
			case "dns-change":
				policy.DNS = json.RawMessage(`{"changed":true}`)
			case "null":
				raw = nil
			case "missing-generation":
				delete(lifecycle, "generation")
			case "extra-field":
				lifecycle["trusted"] = true
			case "wrong-field-case":
				lifecycle["Phase"] = lifecycle["phase"]
				delete(lifecycle, "phase")
			case "bad-phase":
				lifecycle["phase"] = "RESET"
			}
			encoded, _ := json.Marshal(raw)
			reply := engine.execute(command{ID: "reject", Type: "apply", Policy: &policy, ResolverAddress: "127.0.0.1:5300", ExpectedRevision: expected, PendingReset: encoded})
			if reply["error"] == nil || engine.current != before || engine.pendingReset != ticket || before.ctx.Err() != nil || !reflect.DeepEqual(rows, startupPendingSnapshot(engine)) {
				t.Fatal("prepublication rejection changed owner, ticket or pending snapshots")
			}
		})
	}
}

func TestOrdinaryApplyPreservesPendingAndInvalidatesResetTicket(t *testing.T) {
	engine := resetFixtureEngine(t)
	reset := armPendingReset(t, engine)
	row := pendingRow(engine, "http://127.0.0.1:2")
	policy := reset.policy
	policy.Binding.Revision = "3"
	if resetCommand(t, engine, policy, nil)["error"] != nil || engine.pendingReset != nil {
		t.Fatal("ordinary empty update failed to invalidate the ticket")
	}
	row.Generation = engine.current.generation
	if !reflect.DeepEqual(startupPendingSnapshot(engine), []PendingTarget{row}) {
		t.Fatal("ordinary empty update changed pending metadata")
	}
	policy.Binding.Revision = "4"
	if resetCommand(t, engine, policy, map[string]any{"phase": "CUTOVER", "generation": reset.generation})["error"] == nil || len(engine.pending) != 1 {
		t.Fatal("stale ticket consumed after an ordinary accepted update")
	}
}

func TestCutoverPublicationFencesOldRecordAndPreservesNewRecordBeforeReply(t *testing.T) {
	engine := resetFixtureEngine(t)
	reset := armPendingReset(t, engine)
	old := pendingRow(engine, "http://127.0.0.1:2")
	reset.dials.Add(1)
	settled := false
	defer func() {
		if !settled {
			reset.dials.Done()
		}
	}()
	policy := reset.policy
	policy.Binding.Revision = "3"
	result := make(chan *epoch, 1)
	failure := make(chan error, 1)
	go func() {
		next, err := engine.applyPendingReset(policy, "127.0.0.1:5300", "2", &pendingResetRequest{Phase: "CUTOVER", Generation: reset.generation})
		if err != nil {
			failure <- err
		} else {
			result <- next
		}
	}()
	select {
	case <-reset.ctx.Done():
	case <-time.After(time.Second):
		t.Fatal("cutover publication not reached")
	}
	engine.mu.Lock()
	next := engine.current
	engine.mu.Unlock()
	reset.record(old)
	fresh := next.inspect(old.Origin)
	next.record(fresh)
	select {
	case <-result:
		t.Fatal("ACK preceded the old dial barrier")
	default:
	}
	reset.dials.Done()
	settled = true
	select {
	case err := <-failure:
		t.Fatal(err)
	case applied := <-result:
		if applied.pendingResetAck.Generation != reset.generation || applied.pendingResetAck.Revision != "2" || applied.pendingResetAck.Phase != "CONSUMED" {
			t.Fatal("receipt did not bind consumed reset epoch")
		}
	case <-time.After(time.Second):
		t.Fatal("cutover did not settle")
	}
	if fresh.IntentID == old.IntentID || fresh.Generation == old.Generation || !reflect.DeepEqual(startupPendingSnapshot(engine), []PendingTarget{fresh}) {
		t.Fatal("late old record reappeared or new same-key record was erased after publication")
	}
	policy.Binding.Revision = "4"
	if resetCommand(t, engine, policy, map[string]any{"phase": "CUTOVER", "generation": reset.generation})["error"] == nil || len(engine.pending) != 1 {
		t.Fatal("consumed ticket was replayable")
	}
}

func TestLifecycleAckRequiresSettledDialAndCurrentLiveEpoch(t *testing.T) {
	for _, scenario := range []string{"unsettled-dial", "expired-epoch", "realm-changed"} {
		t.Run(scenario, func(t *testing.T) {
			engine := resetFixtureEngine(t)
			previous := engine.current
			previous.dials.Add(1)
			settled := false
			defer func() {
				if !settled {
					previous.dials.Done()
				}
			}()
			policy := previous.policy
			policy.Binding.Revision = "2"
			policy.Grants = []Grant{}
			failure := make(chan error, 1)
			go func() {
				_, err := engine.applyPendingReset(policy, "127.0.0.1:5300", "1", &pendingResetRequest{Phase: "ARM", Generation: previous.generation})
				failure <- err
			}()
			select {
			case <-previous.ctx.Done():
			case <-time.After(time.Second):
				t.Fatal("ARM publication not reached")
			}
			if scenario != "unsettled-dial" {
				engine.mu.Lock()
				if scenario == "expired-epoch" {
					engine.current.cancel()
				} else {
					engine.networkSignature = "changed"
				}
				engine.mu.Unlock()
				previous.dials.Done()
				settled = true
			}
			select {
			case err := <-failure:
				if err == nil {
					t.Fatal("invalid lifecycle ACK accepted")
				}
			case <-time.After(time.Second):
				t.Fatal("lifecycle failure did not settle")
			}
			engine.mu.Lock()
			closed := engine.closed && engine.current == nil && engine.pendingReset == nil
			engine.mu.Unlock()
			if !closed {
				t.Fatal("postpublication failure left owner or ticket usable")
			}
		})
	}
}

func TestArmBeforeBootstrapRejectsWithoutChangingStartupState(t *testing.T) {
	policy := testPolicy()
	policy.Grants = []Grant{}
	engine := fixtureEngine(t, policy)
	pendingRow(engine, "http://127.0.0.1:2")
	before, rows := engine.current, startupPendingSnapshot(engine)
	policy.Binding.Revision = "1"
	if resetCommand(t, engine, policy, map[string]any{"phase": "ARM", "generation": before.generation})["error"] == nil {
		t.Fatal("pre-bootstrap reset was accepted")
	}
	if engine.current != before || before.ctx.Err() != nil || engine.pendingReset != nil || !reflect.DeepEqual(rows, startupPendingSnapshot(engine)) {
		t.Fatal("rejected initial reset changed epoch, ticket or pending")
	}
	policy.Grants = testPolicy().Grants
	if resetCommand(t, engine, policy, nil)["error"] != nil || len(engine.pending) != 0 {
		t.Fatal("ordinary initial startup cutover changed")
	}
}
