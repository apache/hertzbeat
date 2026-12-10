/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { TargetPolicySession } from './target-policy-session.mjs';
import { targetAddressSetFingerprint, pendingResetProtocol } from './egress-target-policy.mjs';

function fixture({ source = 'EXPLICIT_USER_START', grants = [], root = 'http://192.168.20.4:8080', executionMode = 'INTERACTIVE', clockOffsetMs = 0, lifetimeMs = 120_000 } = {}) {
  const deadline = Date.now() + lifetimeMs;
  const generation = randomUUID(), page = {};
  const binding = { leaseId: randomUUID(), contextId: randomUUID(), deadline };
  const targetBinding = { principal: 'operator', workspace: 'default', rootFlowId: 'recording-fixture',
    targetId: 'browser-root', collectorZone: 'collector-a', browserSessionId: binding.contextId,
    revision: '0', expiresAt: deadline };
  let now = Date.now() + clockOffsetMs, applies = [], gateApplies = [], nativeOptions = [], documents = [], networkRevision = 0,
    nativeGeneration = randomUUID(), closed = false, resetGeneration;
  const targets = new Map();
  const inspect = (origin, addresses, classes = addresses.map(() => 'PUBLIC'), eligibility = 'APPROVABLE') => {
    targets.set(origin, { origin, addresses: [...addresses].sort(), addressClasses: classes,
      addressSetFingerprint: targetAddressSetFingerprint(addresses),
      port: Number(new URL(origin).port || (origin.startsWith('https:') ? 443 : 80)),
      private: classes.includes('PRIVATE'), eligibility });
  };
  inspect(root, ['192.168.20.4'], ['PRIVATE']);
  inspect('https://cdn.example:443', ['93.184.215.14']);
  inspect('http://10.0.0.4:8080', ['10.0.0.4'], ['PRIVATE']);
  inspect('http://169.254.169.254:80', ['169.254.169.254'], ['HARD_DENY'], 'HARD_DENY');
  const owner = {
    pendingResetProtocol,
    capability: { provider: 'linux-namespace-smokescreen', mode: 'namespace', status: 'VERIFIED',
      generation, networkPolicyFingerprint: 'a'.repeat(64) },
    inspectTarget: async origin => structuredClone(targets.get(origin)), pendingTargets: async () => [],
    get targetAuthority() { return { protocol: 'managed-target-v1', generation: nativeGeneration, revision: String(networkRevision) }; },
    applyTargetPolicy: async (policy, options) => {
      if (options?.pendingReset) {
        assert.equal(options.expectedRevision, String(networkRevision));
        assert.equal(options.pendingReset.generation, nativeGeneration);
        if (options.pendingReset.phase === 'ARM') assert.deepEqual(policy.grants, []);
        else assert.equal(resetGeneration, nativeGeneration);
      }
      applies.push(structuredClone(policy));
      nativeOptions.push(structuredClone(options)); nativeGeneration = randomUUID();
      resetGeneration = options?.pendingReset?.phase === 'ARM' ? nativeGeneration : undefined;
      return { protocol: 'managed-target-v1', binding: { ...policy.binding, revision: String(++networkRevision) },
        revision: String(networkRevision), generation: nativeGeneration, applied: true,
        networkPolicyFingerprint: owner.capability.networkPolicyFingerprint, authorityFingerprint: 'b'.repeat(64),
        ...(options?.pendingReset ? { pendingReset: { protocol: pendingResetProtocol,
          phase: options.pendingReset.phase === 'ARM' ? 'ARMED' : 'CONSUMED',
          generation: options.pendingReset.phase === 'ARM' ? nativeGeneration : options.pendingReset.generation,
          revision: options.pendingReset.phase === 'ARM' ? String(networkRevision) : options.expectedRevision } } : {}) };
    }, close: async () => { closed = true; },
  };
  const native = { available: true, observe() {}, apply: async origins => { documents.push([...origins]); }, close: async () => {} };
  const policy = new TargetPolicySession({ native, owner, deadline, now: () => now,
    documentGrants: grants, denials: [],
    targetPolicy: { protocol: 'managed-target-v1', binding: targetBinding, grants,
      realmFingerprint: source === 'REVIEWED_FLOW' ? 'a'.repeat(64) : null },
    rootAdmission: { origin: root, source }, executionMode });
  const gate = { available: true, nativeWebSocketCoverage: true,
    applyTargetPolicy: async value => {
      gateApplies.push(structuredClone(value));
      return { protocol: 'dnr-target-v1', applied: true, binding: structuredClone(value.binding),
        revision: value.binding.revision, ownerGeneration: generation };
    }, close: async () => {} };
  policy.attachGate(gate);
  const epoch = { bindingId: randomUUID(), permanent: '0', session: '0' };
  const command = (seq = 1, changes = {}) => ({ binding, seq, nonce: randomUUID(), epoch,
    allowlist: [root], intentId: null, intentDecision: null,
    documentGrants: grants, denials: [],
    targetPolicy: { protocol: 'managed-target-v1', binding: targetBinding, grants,
      realmFingerprint: source === 'REVIEWED_FLOW' ? 'a'.repeat(64) : null }, ...changes });
  let continued = 0, discarded = 0;
  const request = (origin, kind = 'DOCUMENT', extra = {}) => ({ origin, kind, navigation: kind === 'DOCUMENT' ? 'TOP' : null,
    resourceType: kind === 'DOCUMENT' ? 'document' : 'fetch', identity: {}, page,
    isCurrent: () => true, resume: async () => { continued++; }, discard: () => { discarded++; }, ...extra });
  const pendingTarget = origin => {
    const snapshot = structuredClone(targets.get(origin)); delete snapshot.addressClasses;
    return { ...snapshot, intentId: randomUUID(), kind: 'PRIVATE_RESOURCE', navigation: null, resourceType: null,
      observedAt: now, expiresAt: deadline, generation: owner.targetAuthority.generation };
  };
  return { policy, owner, gate, native, page, binding, targetBinding, root, command, request, inspect,
    pendingTarget,
    advances: value => { now += value; }, applies: () => applies, documents: () => documents,
    gateApplies: () => gateApplies, nativeOptions: () => nativeOptions,
    continued: () => continued, discarded: () => discarded, closed: () => closed };
}

test('authenticated explicit start pins an eligible private root before document authorization', async () => {
  const f = fixture();
  try {
    assert.equal(f.policy.capability.status, 'UNVERIFIED');
    const reply = await f.policy.apply(f.command());
    assert.equal(reply.capability.mode, 'managed-target-v1');
    assert.equal(reply.capability.status, 'VERIFIED');
    assert.deepEqual(reply.rootAdmission.addresses, ['192.168.20.4']);
    assert.equal(reply.rootAdmission.origin, f.root);
    assert.equal(f.applies()[0].grants[0].private, true);
    assert.deepEqual(f.documents().at(-1), [f.root]);
    assert.deepEqual((await f.policy.pending(f.binding)).intents, []);
  } finally { await f.policy.close(); }
});

test('the portable proxy has a distinct receipt and requires its matching native provider', async () => {
  for (const [provider, mode, allowed] of [
    ['chromium-fixed-proxy', 'chromium-proxy', true],
    ['chromium-fixed-proxy', 'namespace', false],
    ['linux-namespace-smokescreen', 'chromium-proxy', false],
  ]) {
    const f = fixture();
    Object.assign(f.owner.capability, { provider, mode });
    try {
      if (allowed) {
        const { capability } = await f.policy.apply(f.command());
        assert.equal(capability.status, 'VERIFIED');
        assert.equal(capability.provider, 'chromium-managed-proxy');
        assert.deepEqual(f.documents().at(-1), [f.root]);
      } else {
        await assert.rejects(f.policy.apply(f.command()));
        assert.equal(f.policy.capability.status, 'UNVERIFIED');
      }
    } finally { await f.policy.close(); }
  }
});

test('a public resource pin never grants a document on the same origin', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    await f.policy.request(f.request('https://cdn.example:443', 'PRIVATE_RESOURCE'));
    assert.equal(f.continued(), 1);
    assert.equal(f.policy.allows('https://cdn.example/home'), false);
    const hold = f.policy.request(f.request('https://cdn.example:443'));
    await new Promise(resolve => setImmediate(resolve));
    const intents = (await f.policy.pending(f.binding)).intents;
    assert.equal(intents.length, 1); assert.equal(intents[0].kind, 'DOCUMENT');
    assert.equal(f.continued(), 1);
    await f.policy.close(); await hold;
  } finally { await f.policy.close(); }
});

test('private resource requests deduplicate without losing opaque continuations or exposing URL material', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const requests = [f.policy.request(f.request('http://10.0.0.4:8080', 'PRIVATE_RESOURCE')),
      f.policy.request(f.request('http://10.0.0.4:8080', 'PRIVATE_RESOURCE'))];
    await new Promise(resolve => setImmediate(resolve));
    const pending = await f.policy.pending(f.binding);
    assert.equal(pending.intents.length, 1);
    assert.deepEqual(pending.intents[0].addresses, ['10.0.0.4']);
    assert.equal(f.continued(), 0);
    const intent = pending.intents[0];
    const reply = await f.policy.apply(f.command(2, { intentId: intent.intentId, intentDecision: 'ALLOW',
      targetPolicy: { protocol: 'managed-target-v1', binding: f.targetBinding,
        grants: [{ origin: intent.origin, addresses: intent.addresses, private: true }] } }));
    await Promise.all(requests);
    assert.equal(reply.status, 'APPLIED'); assert.equal(f.continued(), 2);
    assert.equal(JSON.stringify(pending).includes('resume'), false);
    assert.equal(f.policy.allows('http://10.0.0.4:8080/'), false);
  } finally { await f.policy.close(); }
});

test('a run denial aborts held requests and prevents repeated prompts even after address changes', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const hold = f.policy.request(f.request('http://10.0.0.4:8080', 'PRIVATE_RESOURCE'));
    await new Promise(resolve => setImmediate(resolve));
    const intent = (await f.policy.pending(f.binding)).intents[0];
    await f.policy.apply(f.command(2, { intentId: intent.intentId, intentDecision: 'DENY' })); await hold;
    f.inspect(intent.origin, ['10.0.0.5'], ['PRIVATE']);
    await f.policy.request(f.request(intent.origin, 'PRIVATE_RESOURCE'));
    assert.equal(f.continued(), 0); assert.equal(f.discarded(), 2);
    assert.deepEqual((await f.policy.pending(f.binding)).intents, []);
  } finally { await f.policy.close(); }
});

test('protected root destinations cannot be authorized by explicit start', async () => {
  const f = fixture({ root: 'http://169.254.169.254:80' });
  f.inspect(f.root, ['169.254.169.254'], ['HARD_DENY'], 'HARD_DENY');
  try { await assert.rejects(f.policy.apply(f.command()), /DOMAIN_TARGET_FORBIDDEN/); assert.equal(f.documents().length, 0); }
  finally { await f.policy.close(); }
});

test('an unavailable DNS answer at decision time leaves the document blocked and reports the lookup failure', async () => {
  const f = fixture();
  const origin = 'https://cdn.example:443';
  let pendingRequest;
  try {
    await f.policy.apply(f.command());
    pendingRequest = f.policy.request(f.request(origin));
    await new Promise(resolve => setImmediate(resolve));
    const [intent] = (await f.policy.pending(f.binding)).intents;
    f.inspect(origin, [], [], 'UNRESOLVED');
    await assert.rejects(f.policy.apply(f.command(2, { intentId: intent.intentId, intentDecision: 'ALLOW' })), /DOMAIN_TARGET_UNRESOLVED/);
    await pendingRequest;
    assert.equal(f.continued(), 0);
    assert.equal(f.discarded(), 1);
    assert.equal(f.closed(), true);
    assert.equal(f.policy.allows(origin), false);
  } finally {
    await f.policy.close();
    await pendingRequest;
  }
});

test('reviewed roots never inherit fresh private addresses from initial-start provenance', async () => {
  const f = fixture({ source: 'REVIEWED_FLOW', grants: [{ origin: 'http://192.168.20.4:8080', addresses: ['192.168.20.3'], private: true }] });
  try { await assert.rejects(f.policy.apply(f.command()), /DOMAIN_APPROVAL_REQUIRED/); assert.equal(f.documents().length, 0); }
  finally { await f.policy.close(); }
});

test('policy expiry discards pending continuations without closing the whole scope', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const hold = f.policy.request(f.request('http://10.0.0.4:8080', 'PRIVATE_RESOURCE'));
    await new Promise(resolve => setImmediate(resolve));
    f.advances(60_001);
    assert.deepEqual((await f.policy.pending(f.binding)).intents, []); await hold;
    assert.equal(f.closed(), false); assert.equal(f.continued(), 0);
  } finally { await f.policy.close(); }
});

test('a mismatched native owner ACK cannot make any document permission verified', async () => {
  const f = fixture(), original = f.owner.applyTargetPolicy;
  f.owner.applyTargetPolicy = async policy => ({ ...await original(policy), binding: { ...policy.binding, workspace: 'other' } });
  try { await assert.rejects(f.policy.apply(f.command()), /DOMAIN_UNVERIFIED/); assert.equal(f.policy.capability.status, 'UNVERIFIED'); }
  finally { await f.policy.close(); }
});

test('document navigation cannot inherit a changed destination from an existing resource transport grant', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    f.inspect(f.root, ['192.168.20.5'], ['PRIVATE']);
    const hold = f.policy.request(f.request(f.root));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.continued(), 0);
    const intents = (await f.policy.pending(f.binding)).intents;
    assert.equal(intents.length, 1); assert.deepEqual(intents[0].addresses, ['192.168.20.5']);
    await f.policy.close(); await hold;
  } finally { await f.policy.close(); }
});

test('persistent resource rejection wins over retained document transport authority', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    await f.policy.apply(f.command(2, { denials: [{ origin: f.root, kind: 'PRIVATE_RESOURCE' }] }));
    await f.policy.request(f.request(f.root, 'PRIVATE_RESOURCE'));
    assert.equal(f.continued(), 0); assert.equal(f.discarded(), 1);
    await f.policy.request(f.request(f.root, 'DOCUMENT'));
    assert.equal(f.continued(), 1);
  } finally { await f.policy.close(); }
});

test('writer takeover rebinds the outer context only after reset ACK and preserves the physical target owner', async () => {
  const f = fixture(), old = f.binding;
  try {
    await f.policy.apply(f.command());
    const changed = { ...old, contextId: randomUUID() };
    await assert.rejects(f.policy.pending(changed), /DOMAIN_STALE/);
    const resetCommand = f.command(2);
    await assert.rejects(f.policy.release(), /DOMAIN_INVALID/);
    const reset = await f.policy.reset(resetCommand); assert.deepEqual(reset.binding, old);
    assert.deepEqual(await f.policy.reset(resetCommand), reset);
    await f.policy.release(); assert.equal(f.closed(), false);
    await assert.rejects(f.policy.pending(old), /DOMAIN_STALE/);
    await f.policy.pending(changed);
    const calls = f.applies().length;
    const held = f.policy.request(f.request('https://cdn.example:443', 'PRIVATE_RESOURCE'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.applies().length, calls); assert.equal(f.continued(), 0);
    assert.equal(f.discarded(), 0);
    const root = { origin: f.root, addresses: ['192.168.20.4'], private: true };
    await f.policy.apply(f.command(3, { binding: changed, epoch: { bindingId: randomUUID(), permanent: '1', session: '0' },
      documentGrants: [root], targetPolicy: { protocol: 'managed-target-v1', binding: f.targetBinding, grants: [root] } }));
    assert.equal(f.applies().at(-1).binding.browserSessionId, old.contextId);
    await held;
    assert.equal(f.continued(), 1);
    assert.equal((await f.policy.pending(changed)).binding.contextId, changed.contextId);
  } finally { await f.policy.close(); }
});

test('network observations refresh only an already observed public resource pin and retain document purpose', async () => {
  const f = fixture(), origin = 'https://cdn.example:443';
  try {
    await f.policy.apply(f.command());
    await f.policy.request(f.request(origin, 'PRIVATE_RESOURCE'));
    f.inspect(origin, ['93.184.215.15']);
    f.owner.pendingTargets = async () => [f.pendingTarget(origin)];
    await f.policy.waitForApproval();
    assert.deepEqual(f.applies().at(-1).grants.find(value => value.origin === origin).addresses, ['93.184.215.15']);
    assert.equal(f.policy.allows(origin), false);
    assert.deepEqual((await f.policy.pending(f.binding)).intents, []);
    assert.equal((await f.policy.pending(f.binding)).observations.find(value => value.origin === origin).kind, 'PUBLIC_RESOURCE');
    assert.equal(f.continued(), 1, 'a failed native CONNECT is never replayed');
  } finally { await f.policy.close(); }
});

for (const knownDocument of [false, true]) {
  test(`a public native observation cannot infer authority from raw CONNECT (${knownDocument ? 'document' : 'unknown'})`, async () => {
    const f = fixture(), origin = knownDocument ? f.root : 'https://cdn.example:443';
    try {
      await f.policy.apply(f.command());
      const calls = f.applies().length;
      f.inspect(origin, ['93.184.215.15']);
      f.owner.pendingTargets = async () => [f.pendingTarget(origin)];
      if (knownDocument) {
        await assert.rejects(f.policy.waitForApproval(), error => {
          assert.equal(error.code, 'BROWSER_TARGET_POLICY_CONFLICT');
          assert.equal(error.diagnostic, 'PUBLIC_DOCUMENT_PIN');
          return true;
        });
      } else {
        const before = structuredClone([f.gateApplies(), f.documents(), f.continued()]);
        for (let i = 0; i < 2; i++) {
          await f.policy.waitForApproval();
          assert.deepEqual((await f.policy.pending(f.binding)).intents, []);
        }
        assert.deepEqual([f.gateApplies(), f.documents(), f.continued()], before);
        assert.equal(f.policy.failure, undefined);
        assert.equal(f.policy.allows(origin), false);
      }
      assert.equal(f.applies().length, calls);
      assert.equal(f.closed(), false);
    } finally { await f.policy.close(); }
  });
}

test('reset gap holds are bounded and expire without restoring any old authority', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command()); await f.policy.reset(f.command(2));
    const held = Array.from({ length: 32 }, () => f.policy.request(f.request('https://cdn.example:443', 'PRIVATE_RESOURCE')));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.discarded(), 0); assert.equal(f.continued(), 0);
    await f.policy.request(f.request('https://cdn.example:443', 'PRIVATE_RESOURCE'));
    assert.equal(f.discarded(), 1); assert.equal(f.policy.failure, 'BROWSER_TARGET_LIMIT');
    f.advances(60_001);
    assert.equal(f.policy.waiting, false); await Promise.all(held);
    assert.equal(f.discarded(), 33); assert.equal(f.continued(), 0);
    assert.deepEqual(f.applies().at(-1).grants, []);
    assert.equal(f.closed(), false);
  } finally { await f.policy.close(); }
});

test('a fresh native ACK cannot revive a request that expired during its wait', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command()); await f.policy.reset(f.command(2));
    const binding = { ...f.binding, contextId: randomUUID() };
    const held = f.policy.request(f.request('https://cdn.example:443', 'PRIVATE_RESOURCE'));
    await new Promise(resolve => setImmediate(resolve));
    const apply = f.owner.applyTargetPolicy;
    f.owner.applyTargetPolicy = async (policy, options) => {
      f.owner.applyTargetPolicy = apply;
      const reply = await apply(policy, options); f.advances(60_001); return reply;
    };
    const root = { origin: f.root, addresses: ['192.168.20.4'], private: true };
    await f.policy.apply(f.command(3, { binding, epoch: { bindingId: randomUUID(), permanent: '1', session: '0' },
      documentGrants: [root], targetPolicy: { protocol: 'managed-target-v1', binding: f.targetBinding, grants: [root] } }));
    await held;
    assert.equal(f.continued(), 0); assert.equal(f.discarded(), 1);
    assert.equal(f.policy.failure, 'BROWSER_TARGET_AUTHORIZATION_REQUIRED');
    assert.equal(f.closed(), false);
  } finally { await f.policy.close(); }
});

test('unattended execution collects native private changes before continuing and never waits for a UI decision', async () => {
  const f = fixture({ executionMode: 'UNATTENDED' }), origin = 'http://10.0.0.4:8080';
  try {
    await f.policy.apply(f.command());
    f.owner.pendingTargets = async () => [f.pendingTarget(origin)];
    await assert.rejects(f.policy.waitForApproval(), /BROWSER_TARGET_AUTHORIZATION_REQUIRED/);
    assert.deepEqual((await f.policy.pending(f.binding)).intents, []);
    assert.equal(f.closed(), false);
  } finally { await f.policy.close(); }
});

test('rejecting a changed private resource set does not revoke the independently pinned root document', async () => {
  const f = fixture();
  let held;
  try {
    await f.policy.apply(f.command());
    f.inspect(f.root, ['192.168.20.5'], ['PRIVATE']);
    held = f.policy.request(f.request(f.root, 'PRIVATE_RESOURCE'));
    await new Promise(resolve => setImmediate(resolve));
    f.owner.pendingTargets = async () => [f.pendingTarget(f.root)];
    const intent = (await f.policy.pending(f.binding)).intents[0];
    assert.equal(intent.kind, 'PRIVATE_RESOURCE');
    await f.policy.apply(f.command(2, { intentId: intent.intentId, intentDecision: 'DENY' })); await held;
    f.owner.pendingTargets = async () => [];
    f.inspect(f.root, ['192.168.20.4'], ['PRIVATE']);
    await f.policy.request(f.request(f.root, 'DOCUMENT'));
    assert.equal(f.continued(), 1); assert.equal(f.policy.allows(f.root), true);
    await f.policy.request(f.request(f.root, 'PRIVATE_RESOURCE'));
    assert.equal(f.continued(), 1);
  } finally { await f.policy.close(); await held; }
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('private transport metadata cannot invent a browser resource scheme or purpose', async () => {
  for (const origin of ['https://socket.fixture.invalid:80', 'http://192.168.20.4:8080']) {
    const f = fixture();
    try {
      await f.policy.apply(f.command());
      f.inspect(origin, ['10.23.1.8'], ['PRIVATE']);
      f.owner.pendingTargets = async () => [f.pendingTarget(origin)];
      const before = f.applies().length;
      await assert.rejects(f.policy.pending(f.binding), /BROWSER_TARGET_POLICY_CONFLICT/);
      assert.equal(f.applies().length, before);
      assert.equal(f.closed(), false);
    } finally { await f.policy.close(); }
  }
});

test('a real WebSocket DNS change keeps its browser origin and never adopts the CONNECT scheme', async () => {
  const f = fixture(), origin = 'http://socket.fixture.invalid:80', transport = 'https://socket.fixture.invalid:80';
  let held;
  try {
    f.inspect(origin, ['93.184.215.14']);
    await f.policy.apply(f.command());
    await f.policy.request(f.request(origin, 'PRIVATE_RESOURCE', { resourceType: 'websocket' }));
    f.inspect(origin, ['10.23.1.8'], ['PRIVATE']); f.inspect(transport, ['10.23.1.8'], ['PRIVATE']);
    held = f.policy.request(f.request(origin, 'PRIVATE_RESOURCE', { resourceType: 'websocket' }));
    await new Promise(resolve => setImmediate(resolve));
    f.owner.pendingTargets = async () => [f.pendingTarget(transport)];
    const pending = await f.policy.pending(f.binding);
    assert.deepEqual(pending.intents.map(value => value.origin), [origin]);
    assert.deepEqual(pending.intents[0].addresses, ['10.23.1.8']);
    assert.equal(f.continued(), 1);
    assert.deepEqual(f.applies().at(-1).grants.find(value => value.origin === origin).addresses, ['93.184.215.14']);
    assert.equal(f.applies().at(-1).grants.some(value => value.origin === transport), false);
  } finally { await f.policy.close(); await held; }
});

test('transport DNS metadata cannot hide a different browser approval snapshot', async () => {
  const f = fixture(), origin = 'http://socket.fixture.invalid:80', transport = 'https://socket.fixture.invalid:80';
  let held;
  try {
    f.inspect(origin, ['10.23.1.8'], ['PRIVATE']); f.inspect(transport, ['10.23.1.9'], ['PRIVATE']);
    await f.policy.apply(f.command());
    held = f.policy.request(f.request(origin, 'PRIVATE_RESOURCE', { resourceType: 'websocket' }));
    await new Promise(resolve => setImmediate(resolve));
    f.owner.pendingTargets = async () => [f.pendingTarget(transport)];
    await assert.rejects(f.policy.pending(f.binding), /BROWSER_TARGET_POLICY_CONFLICT/);
    f.owner.pendingTargets = async () => [];
    const pending = await f.policy.pending(f.binding);
    assert.deepEqual(pending.intents.map(value => value.origin), [origin]);
    assert.deepEqual(pending.intents[0].addresses, ['10.23.1.8']);
    assert.equal(f.continued(), 0);
    assert.equal(f.closed(), false);
  } finally { await f.policy.close(); await held; }
});

test('a native failed address snapshot cannot be replaced by a later matching DNS result', async () => {
  const f = fixture(), origin = 'http://socket.fixture.invalid:80', transport = 'https://socket.fixture.invalid:80';
  let held;
  try {
    f.inspect(origin, ['10.23.1.8'], ['PRIVATE']); f.inspect(transport, ['10.23.1.9'], ['PRIVATE']);
    await f.policy.apply(f.command());
    held = f.policy.request(f.request(origin, 'PRIVATE_RESOURCE', { resourceType: 'websocket' }));
    await new Promise(resolve => setImmediate(resolve));
    const failed = f.pendingTarget(transport);
    f.inspect(transport, ['10.23.1.8'], ['PRIVATE']);
    f.owner.pendingTargets = async () => [failed];
    const beforeNative = structuredClone(f.applies());
    await f.policy.pending(f.binding);
    assert.deepEqual(f.applies(), beforeNative);
    assert.equal(f.policy.failure, undefined);
    f.owner.pendingTargets = async () => [];
    assert.deepEqual((await f.policy.pending(f.binding)).intents.map(value => value.origin), [origin]);
    assert.equal(f.continued(), 0);
  } finally { await f.policy.close(); await held; }
});

for (const change of ['reset', 'resource-deny']) {
  test(`a late resource inspection cannot undo an acknowledged ${change}`, async () => {
    const f = fixture(), inspection = deferred(), entered = deferred();
    let request;
    try {
      await f.policy.apply(f.command());
      const inspect = f.owner.inspectTarget;
      f.owner.inspectTarget = async origin => { entered.resolve(); await inspection.promise; return inspect(origin); };
      request = f.policy.request(f.request(f.root, 'PRIVATE_RESOURCE'));
      await entered.promise;
      const command = f.command(2, change === 'reset' ? {} : { denials: [{ origin: f.root, kind: 'PRIVATE_RESOURCE' }] });
      await (change === 'reset' ? f.policy.reset(command) : f.policy.apply(command));
      const applied = f.applies().length;
      inspection.resolve(); await request;
      assert.equal(f.applies().length, applied); assert.equal(f.continued(), 0); assert.equal(f.discarded(), 1);
      assert.equal(f.closed(), false); assert.equal(f.policy.failure, undefined);
      if (change === 'reset') assert.deepEqual(f.applies().at(-1).grants, []);
      else assert.equal(f.gateApplies().at(-1).grants.some(value => value.origin === f.root), false);
    } finally { inspection.resolve(); await request; await f.policy.close(); }
  });
}

test('a new scheme quiesces its existing transport authority before publishing either final barrier', async () => {
  const oldOrigin = 'https://socket.fixture.invalid:8080', addedOrigin = 'http://socket.fixture.invalid:8080';
  const previous = { origin: oldOrigin, addresses: ['10.23.1.8'], private: true };
  const added = { origin: addedOrigin, addresses: ['10.23.1.9'], private: true };
  const f = fixture({ grants: [previous] }), first = deferred(), final = deferred();
  let held, work, calls = 0, replied = false;
  try {
    f.inspect(oldOrigin, previous.addresses, ['PRIVATE']); f.inspect(addedOrigin, added.addresses, ['PRIVATE']);
    await f.policy.apply(f.command());
    held = f.policy.request(f.request(addedOrigin, 'PRIVATE_RESOURCE'));
    await new Promise(resolve => setImmediate(resolve));
    const intent = (await f.policy.pending(f.binding)).intents[0], nativeApply = f.owner.applyTargetPolicy;
    const before = f.gateApplies().length;
    f.owner.applyTargetPolicy = async (policy, options) => {
      const phase = ++calls;
      await (phase === 1 ? first.promise : final.promise);
      return nativeApply(policy, options);
    };
    work = f.policy.apply(f.command(2, { intentId: intent.intentId, intentDecision: 'ALLOW',
      targetPolicy: { protocol: 'managed-target-v1', binding: f.targetBinding, grants: [previous, added] } }))
      .then(value => { replied = true; return value; });
    void work.catch(() => {});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 1); assert.equal(replied, false);
    assert.deepEqual(f.gateApplies()[before].grants.map(value => value.origin), [f.root]);
    first.resolve(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 2); assert.equal(replied, false);
    assert.deepEqual(f.gateApplies()[before + 1].grants.map(value => value.origin).sort(), [f.root, oldOrigin, addedOrigin].sort());
    assert.deepEqual(f.applies().at(-1).grants.find(value => value.origin === addedOrigin), added);
    final.resolve(); await work; await held;
    assert.equal(replied, true);
    assert.equal(f.applies().at(-1).binding.revision, '3');
  } finally {
    first.resolve(); final.resolve(); await work?.catch(() => {});
    await f.policy.close(); await held;
  }
});

async function schemeChange() {
  const previous = { origin: 'https://socket.fixture.invalid:8080', addresses: ['10.23.1.8'], private: true };
  const added = { origin: 'http://socket.fixture.invalid:8080', addresses: ['10.23.1.9'], private: true };
  const f = fixture({ grants: [previous] });
  f.inspect(previous.origin, previous.addresses, ['PRIVATE']); f.inspect(added.origin, added.addresses, ['PRIVATE']);
  await f.policy.apply(f.command());
  const held = f.policy.request(f.request(added.origin));
  await new Promise(resolve => setImmediate(resolve));
  const intent = (await f.policy.pending(f.binding)).intents[0];
  return { f, held, command: f.command(2, { intentId: intent.intentId, intentDecision: 'ALLOW',
    allowlist: [f.root, added.origin], documentGrants: [previous, added],
    targetPolicy: { protocol: 'managed-target-v1', binding: f.targetBinding, grants: [previous, added] } }) };
}

for (const [stage, expectedGateCalls, expectedNativeCalls] of [
  ['quiesce-dnr', 1, 0], ['quiesce-native', 1, 1], ['publish-dnr', 2, 1], ['publish-native', 2, 2],
]) {
  test(`a mismatched ${stage} ACK cannot publish document authority or complete an approval`, async () => {
    const { f, held, command } = await schemeChange();
    const gateApply = f.gate.applyTargetPolicy, nativeApply = f.owner.applyTargetPolicy;
    let gateCalls = 0, nativeCalls = 0;
    const documents = f.documents().length;
    f.gate.applyTargetPolicy = async value => {
      const phase = ++gateCalls, reply = await gateApply(value);
      return stage === (phase === 1 ? 'quiesce-dnr' : 'publish-dnr') ? { ...reply, ownerGeneration: randomUUID() } : reply;
    };
    f.owner.applyTargetPolicy = async (value, options) => {
      const phase = ++nativeCalls, reply = await nativeApply(value, options);
      return stage === (phase === 1 ? 'quiesce-native' : 'publish-native')
        ? { ...reply, binding: { ...reply.binding, principal: 'other' } } : reply;
    };
    try {
      await assert.rejects(f.policy.apply(command), /DOMAIN_UNVERIFIED/);
      assert.equal(f.documents().length, documents);
      assert.equal(f.policy.capability.status, 'UNVERIFIED'); assert.equal(f.closed(), true);
      assert.equal(gateCalls, expectedGateCalls);
      assert.equal(nativeCalls, expectedNativeCalls);
    } finally { await f.policy.close(); await held; }
  });
}

test('close during final DNR readback cannot start the second native phase', async () => {
  const { f, held, command } = await schemeChange(), finalDnr = deferred();
  const gateApply = f.gate.applyTargetPolicy, nativeApply = f.owner.applyTargetPolicy;
  let gateCalls = 0, nativeCalls = 0, work;
  const documents = f.documents().length;
  f.gate.applyTargetPolicy = async value => {
    const reply = await gateApply(value);
    if (++gateCalls === 2) await finalDnr.promise;
    return reply;
  };
  f.owner.applyTargetPolicy = async (value, options) => { ++nativeCalls; return nativeApply(value, options); };
  try {
    work = f.policy.apply(command); void work.catch(() => {});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(gateCalls, 2); assert.equal(nativeCalls, 1);
    await f.policy.close(); finalDnr.resolve(); await assert.rejects(work, /DOMAIN_STALE/);
    assert.equal(nativeCalls, 1); assert.equal(f.documents().length, documents);
    assert.equal(f.policy.capability.status, 'UNVERIFIED');
  } finally { finalDnr.resolve(); await work?.catch(() => {}); await f.policy.close(); await held; }
});

test('a superseded accepted native phase closes its owner before a queued rollback can reuse local pins', async () => {
  const root = 'https://socket.fixture.invalid:80';
  const previous = { origin: root, addresses: ['10.23.1.8'], private: true };
  const changed = { origin: root, addresses: ['10.23.1.9'], private: true };
  const f = fixture({ root, grants: [previous] }), reached = deferred(), release = deferred();
  let work, rollback, timer;
  try {
    f.inspect(root, previous.addresses, ['PRIVATE']); await f.policy.apply(f.command());
    const nativeApply = f.owner.applyTargetPolicy;
    f.owner.applyTargetPolicy = async (policy, options) => {
      const reply = await nativeApply(policy, options);
      if (policy.binding.revision === '3') { reached.resolve(); await release.promise; }
      return reply;
    };
    work = f.policy.apply(f.command(2, { documentGrants: [changed],
      targetPolicy: { protocol: 'managed-target-v1', binding: f.targetBinding, grants: [changed] } }));
    void work.catch(() => {});
    await Promise.race([reached.promise, new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Native final ACK checkpoint was not reached')), 1500);
    })]);
    clearTimeout(timer);
    rollback = f.policy.apply(f.command(3)); void rollback.catch(() => {});
    release.resolve();
    await assert.rejects(work, /DOMAIN_STALE/); await assert.rejects(rollback, /DOMAIN_CLOSED/);
    assert.equal(f.closed(), true); assert.equal(f.policy.capability.status, 'UNVERIFIED');
    assert.equal(f.applies().at(-1).binding.revision, '3');
    assert.deepEqual(f.applies().at(-1).grants.find(value => value.origin === root), changed);
  } finally { clearTimeout(timer); release.resolve(); await Promise.allSettled([work, rollback]); await f.policy.close(); }
});

test('a real public resource DNS change renews only its exact resource pin', async () => {
  const f = fixture(), origin = 'https://cdn.example:443';
  try {
    await f.policy.apply(f.command()); await f.policy.request(f.request(origin, 'PRIVATE_RESOURCE'));
    f.inspect(origin, ['93.184.215.15']);
    const before = f.gateApplies().length;
    await f.policy.request(f.request(origin, 'PRIVATE_RESOURCE'));
    assert.deepEqual(f.applies().at(-1).grants.find(value => value.origin === origin).addresses, ['93.184.215.15']);
    assert.deepEqual(f.gateApplies()[before].grants.map(value => value.origin), [f.root]);
    assert.equal(f.policy.allows(origin), false); assert.equal(f.continued(), 2);
  } finally { await f.policy.close(); }
});

test('authorization waits for DNR readback before native apply and both ACKs before replying', async () => {
  const f = fixture(), dnr = deferred(), transport = deferred();
  const gateApply = f.gate.applyTargetPolicy, nativeApply = f.owner.applyTargetPolicy;
  let dnrEntered = false, nativeEntered = false, replied = false, work;
  f.gate.applyTargetPolicy = async value => { dnrEntered = true; await dnr.promise; return gateApply(value); };
  f.owner.applyTargetPolicy = async (value, options) => {
    nativeEntered = true; await transport.promise; return nativeApply(value, options);
  };
  try {
    f.targetBinding.revision = '400';
    work = f.policy.apply(f.command()).then(reply => { replied = true; return reply; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(dnrEntered, true); assert.equal(nativeEntered, false); assert.equal(replied, false);
    dnr.resolve(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(nativeEntered, true); assert.equal(replied, false);
    transport.resolve(); const reply = await work;
    assert.equal(reply.capability.status, 'VERIFIED');
    assert.equal(f.gateApplies()[0].binding.revision, '1');
    assert.equal(f.applies()[0].binding.revision, '1');
    assert.notEqual(f.owner.targetAuthority.generation, f.owner.capability.generation);
  } finally {
    dnr.resolve(); transport.resolve(); await Promise.allSettled([work, f.policy.close()]);
  }
});

for (const changed of ['ownerGeneration', 'revision', 'owner']) {
  test(`a mismatched DNR ${changed} readback cannot reach native apply`, async () => {
    const f = fixture(), apply = f.gate.applyTargetPolicy;
    f.gate.applyTargetPolicy = async value => {
      const ack = await apply(value);
      return changed === 'owner' ? { ...ack, binding: { ...ack.binding, workspace: 'other' } }
        : { ...ack, [changed]: changed === 'revision' ? '999' : randomUUID() };
    };
    try {
      await assert.rejects(f.policy.apply(f.command()), /DOMAIN_UNVERIFIED/);
      assert.equal(f.applies().length, 0); assert.equal(f.documents().length, 0);
    } finally { await f.policy.close(); }
  });
}

test('native revision must match the preceding DNR readback counter', async () => {
  const f = fixture(), apply = f.owner.applyTargetPolicy;
  f.owner.applyTargetPolicy = async (value, options) => {
    const ack = await apply(value, options);
    return { ...ack, revision: '999', binding: { ...ack.binding, revision: '999' } };
  };
  try {
    await assert.rejects(f.policy.apply(f.command()), /DOMAIN_UNVERIFIED/);
    assert.equal(f.documents().length, 0);
  } finally { await f.policy.close(); }
});

test('a changed native authority during DNR readback cannot receive the pending grant', async () => {
  const f = fixture(), apply = f.gate.applyTargetPolicy, changedGeneration = randomUUID();
  f.gate.applyTargetPolicy = async value => {
    const ack = await apply(value);
    Object.defineProperty(f.owner, 'targetAuthority', { get: () => ({
      protocol: 'managed-target-v1', generation: changedGeneration, revision: '4',
    }) });
    return ack;
  };
  try {
    await assert.rejects(f.policy.apply(f.command()), /DOMAIN_UNVERIFIED/);
    assert.equal(f.applies().length, 0); assert.equal(f.documents().length, 0);
  } finally { await f.policy.close(); }
});

test('a resource denial removes its WS origin while retaining independently pinned document transport', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    await f.policy.apply(f.command(2, { denials: [{ origin: f.root, kind: 'PRIVATE_RESOURCE' }] }));
    assert.equal(f.gateApplies().length, 2);
    assert.equal(f.gateApplies().at(-1).grants.some(grant => grant.origin === f.root), false);
    assert.equal(f.applies().at(-1).grants.some(grant => grant.origin === f.root), true);
    assert.deepEqual(f.nativeOptions().at(-1).revokeOrigins, [f.root]);
    assert.equal(f.policy.allows(f.root), true);
  } finally { await f.policy.close(); }
});

test('a DNR ACK returned after close cannot start a native policy update', async () => {
  const f = fixture(), released = deferred(), apply = f.gate.applyTargetPolicy;
  let entered = false, work;
  f.gate.applyTargetPolicy = async value => { entered = true; await released.promise; return apply(value); };
  try {
    work = f.policy.apply(f.command());
    const rejected = assert.rejects(work, /DOMAIN_STALE|DOMAIN_CLOSED|DOMAIN_UNVERIFIED/);
    await new Promise(resolve => setImmediate(resolve)); assert.equal(entered, true);
    await f.policy.close(); released.resolve(); await rejected;
    assert.equal(f.applies().length, 0); assert.equal(f.documents().length, 0);
  } finally { released.resolve(); await Promise.allSettled([work, f.policy.close()]); }
});

function freshAfterReset(f, seq = 3, changes = {}) {
  const root = { origin: f.root, addresses: ['192.168.20.4'], private: true };
  return f.command(seq, { binding: { ...f.binding, contextId: randomUUID() },
    epoch: { bindingId: randomUUID(), permanent: '1', session: '0' },
    documentGrants: [root], targetPolicy: { protocol: 'managed-target-v1', binding: f.targetBinding, grants: [root] }, ...changes });
}

test('reset arms once and first fresh binding consumes the captured native epoch exactly once', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const before = f.owner.targetAuthority, reset = f.command(2);
    await f.policy.reset(reset);
    const armed = f.owner.targetAuthority;
    assert.deepEqual(f.nativeOptions().at(-1), { revokeOrigins: [],
      pendingReset: { phase: 'ARM', generation: before.generation }, expectedRevision: before.revision });
    await f.policy.reset(reset);
    assert.equal(f.applies().length, 2);
    await f.policy.release();
    const fresh = freshAfterReset(f);
    const reply = await f.policy.apply(fresh);
    assert.equal(reply.status, 'APPLIED');
    assert.deepEqual(f.nativeOptions().at(-1), { revokeOrigins: [],
      pendingReset: { phase: 'CUTOVER', generation: armed.generation }, expectedRevision: armed.revision });
    assert.notEqual(armed.generation, f.owner.capability.generation);
    assert.notEqual(armed.generation, f.owner.targetAuthority.generation);
    await f.policy.apply(fresh); assert.equal(f.applies().length, 3);
    await assert.rejects(f.policy.reset(reset), /DOMAIN_STALE/);
    await f.policy.apply({ ...fresh, seq: 4, nonce: randomUUID() });
    assert.deepEqual(f.nativeOptions().at(-1), { revokeOrigins: [] });
  } finally { await f.policy.close(); }
});

for (const stage of ['dnr', 'native', 'document', 'expiry', 'realm']) {
  test(`failed reset ${stage} ACK never enables release or a fresh cutover`, async () => {
    const f = fixture();
    try {
      await f.policy.apply(f.command());
      if (stage === 'dnr') f.gate.applyTargetPolicy = async () => { throw new Error('fixed failure'); };
      if (stage === 'native') {
        const apply = f.owner.applyTargetPolicy;
        f.owner.applyTargetPolicy = async (policy, options) => { const ack = await apply(policy, options); delete ack.pendingReset; return ack; };
      }
      if (stage === 'expiry' || stage === 'realm') {
        const apply = f.owner.applyTargetPolicy;
        f.owner.applyTargetPolicy = async (policy, options) => {
          const ack = await apply(policy, options);
          if (stage === 'expiry') f.advances(120_001);
          else f.owner.capability = { ...f.owner.capability, networkPolicyFingerprint: 'c'.repeat(64) };
          return ack;
        };
      }
      if (stage === 'document') f.native.apply = async () => { throw new Error('fixed failure'); };
      await assert.rejects(f.policy.reset(f.command(2)), /DOMAIN_APPLY_FAILED|DOMAIN_UNVERIFIED/);
      assert.equal(f.closed(), true); assert.equal(f.policy.capability.status, 'UNVERIFIED');
      await assert.rejects(f.policy.release(), /DOMAIN_INVALID/);
      await assert.rejects(f.policy.apply(freshAfterReset(f)), /DOMAIN_CLOSED/);
    } finally { await f.policy.close(); }
  });
}

test('reset awaits document ACK and a late close cannot publish its ticket', async () => {
  const f = fixture(), entered = deferred(), finish = deferred(); let work;
  try {
    await f.policy.apply(f.command());
    f.native.apply = async () => { entered.resolve(); await finish.promise; };
    work = f.policy.reset(f.command(2)); void work.catch(() => {});
    await entered.promise;
    assert.equal(f.policy.capability.status, 'UNVERIFIED');
    await f.policy.close(); finish.resolve();
    await assert.rejects(work, /DOMAIN_STALE/);
    await assert.rejects(f.policy.release(), /DOMAIN_INVALID/);
    assert.equal(f.nativeOptions().at(-1).pendingReset.phase, 'ARM');
  } finally { finish.resolve(); await work?.catch(() => {}); await f.policy.close(); }
});

for (const field of ['protocol', 'phase', 'generation', 'revision', 'extra']) {
  test(`fresh cutover rejects an unbound ${field} lifecycle receipt`, async () => {
    const f = fixture();
    try {
      await f.policy.apply(f.command()); await f.policy.reset(f.command(2));
      const documents = f.documents().length, apply = f.owner.applyTargetPolicy;
      f.owner.applyTargetPolicy = async (policy, options) => {
        const ack = await apply(policy, options);
        ack.pendingReset[field] = field === 'generation' ? ack.generation : field === 'revision' ? ack.revision : 'wrong';
        return ack;
      };
      await assert.rejects(f.policy.apply(freshAfterReset(f)), /DOMAIN_UNVERIFIED/);
      assert.equal(f.documents().length, documents); assert.equal(f.closed(), true);
    } finally { await f.policy.close(); }
  });
}

test('an intervening ordinary native update cannot rebase a captured reset ticket', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command()); await f.policy.reset(f.command(2));
    const captured = f.owner.targetAuthority;
    await f.owner.applyTargetPolicy({ protocol: 'managed-target-v1', binding: { ...f.targetBinding, revision: '3' }, grants: [] }, {});
    const calls = f.applies().length;
    await assert.rejects(f.policy.apply(freshAfterReset(f)), /DOMAIN_STALE/);
    assert.equal(f.applies().length, calls); assert.equal(f.closed(), true);
    assert.notEqual(captured.generation, f.owner.targetAuthority.generation);
  } finally { await f.policy.close(); }
});

test('reset ticket does not relax retired context, lease, deadline or reset replay guards', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command()); await f.policy.reset(f.command(2));
    const next = freshAfterReset(f), calls = f.applies().length;
    await assert.rejects(f.policy.apply({ ...next, binding: f.binding }), /DOMAIN_STALE/);
    await assert.rejects(f.policy.apply({ ...next, binding: { ...next.binding, leaseId: randomUUID() } }), /DOMAIN_STALE/);
    await assert.rejects(f.policy.apply({ ...next, binding: { ...next.binding, deadline: f.binding.deadline + 1 } }), /DOMAIN_INVALID/);
    await assert.rejects(f.policy.reset({ ...next, seq: 3 }), /DOMAIN_STALE/);
    assert.equal(f.applies().length, calls);
    await f.policy.apply(next); assert.equal(f.closed(), false);
  } finally { await f.policy.close(); }
});

test('missing lifecycle capability and Flow supplied lifecycle fields never authorize a target', async () => {
  const f = fixture();
  try {
    const input = f.command(); input.targetPolicy.pendingReset = { phase: 'ARM', generation: randomUUID() };
    await assert.rejects(f.policy.apply(input), /DOMAIN_INVALID/);
    delete f.owner.pendingResetProtocol;
    await assert.rejects(f.policy.apply(f.command()), /DOMAIN_UNVERIFIED/);
    assert.equal(f.applies().length, 0); assert.equal(f.documents().length, 0);
  } finally { await f.policy.close(); }
});


test('reset before the initial target bootstrap ACK cannot bypass explicit root admission', async () => {
  const f = fixture();
  try {
    await assert.rejects(f.policy.reset(f.command()), /DOMAIN_STALE/);
    assert.equal(f.applies().length, 0); assert.equal(f.gateApplies().length, 0); assert.equal(f.documents().length, 0);
    assert.equal(f.policy.capability.status, 'UNVERIFIED');
    const reply = await f.policy.apply(f.command());
    assert.equal(reply.rootAdmission.origin, f.root); assert.equal(reply.status, 'APPLIED');
    await f.policy.reset(f.command(2));
    assert.equal(f.nativeOptions().at(-1).pendingReset.phase, 'ARM');
  } finally { await f.policy.close(); }
});


for (const ordering of ['observer-first', 'browser-first']) {
  test(`an in-flight browser registration supplies private correlation (${ordering})`, { timeout: 2000 }, async () => {
    const f = fixture(), entered = deferred(), release = deferred(), origin = 'http://10.0.0.4:8080';
    let request, observation, requestSettled = false;
    try {
      await f.policy.apply(f.command()); await f.policy.reset(f.command(2)); await f.policy.release();
      const fresh = freshAfterReset(f); await f.policy.apply(fresh);
      const inspect = f.owner.inspectTarget, snapshot = await inspect(origin), row = f.pendingTarget(origin);
      f.owner.inspectTarget = async () => { entered.resolve(); await release.promise; return snapshot; };
      f.owner.pendingTargets = async () => [row];
      const browser = () => {
        request = f.policy.request(f.request(origin, 'PRIVATE_RESOURCE'));
        void request.then(() => { requestSettled = true; });
      };
      if (ordering === 'observer-first') { observation = f.policy.pending(fresh.binding); await entered.promise; browser(); }
      else { browser(); await entered.promise; observation = f.policy.pending(fresh.binding); }
      void observation.catch(() => {});
      await new Promise(resolve => setImmediate(resolve)); release.resolve();
      const reply = await observation;
      assert.equal(reply.capability.status, 'VERIFIED'); assert.equal(f.policy.failure, undefined);
      assert.equal(reply.intents.length, 1); assert.equal(reply.intents[0].origin, origin);
      assert.equal(requestSettled, false, 'network observation must not await the human approval continuation');
      assert.equal(f.applies().length, 3); assert.equal(f.continued(), 0);
      assert.equal(f.applies().at(-1).grants.some(value => value.origin === origin), false);
    } finally { release.resolve(); await f.policy.close(); await Promise.allSettled([request, observation]); }
    assert.equal(f.closed(), true); assert.equal(f.discarded(), 1);
  });
}

async function inspectionRegistration(extra = {}) {
  const f = fixture(), origin = 'http://registration.fixture.invalid:8080', transport = 'https://registration.fixture.invalid:8080';
  const entered = deferred(), release = deferred(), observed = deferred();
  await f.policy.apply(f.command());
  f.inspect(origin, ['10.23.1.8'], ['PRIVATE']); f.inspect(transport, ['10.23.1.8'], ['PRIVATE']);
  const inspect = f.owner.inspectTarget, snapshot = await inspect(origin), row = f.pendingTarget(transport);
  f.owner.inspectTarget = async value => {
    if (value === origin) { entered.resolve(); return await release.promise ?? snapshot; }
    const result = await inspect(value); if (value === transport) observed.resolve(); return result;
  };
  f.owner.pendingTargets = async () => [row];
  const request = f.policy.request(f.request(origin, 'PRIVATE_RESOURCE', extra));
  await entered.promise;
  let settled = false;
  const observation = f.policy.observeNetwork();
  void observation.then(() => { settled = true; }, () => { settled = true; });
  await observed.promise;
  // Drain to the unresolved registration barrier, without relying on a timing delay.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  return { f, origin, transport, inspect, snapshot, row, release, request, observation,
    close: async () => { release.resolve(); await f.policy.close(); await Promise.allSettled([request, observation]); } };
}

test('a registration phase cannot replace the failed native address snapshot', { timeout: 2000 }, async () => {
  const r = await inspectionRegistration();
  try {
    const changed = { ...r.snapshot, addresses: ['10.23.1.9'], addressSetFingerprint: targetAddressSetFingerprint(['10.23.1.9']) };
    r.release.resolve(changed);
    await assert.rejects(r.observation, /BROWSER_TARGET_POLICY_CONFLICT/);
    r.f.owner.pendingTargets = async () => [];
    const pending = await r.f.policy.pending(r.f.binding);
    assert.deepEqual(pending.intents[0].addresses, ['10.23.1.9']);
    assert.equal(r.f.applies().length, 1); assert.equal(r.f.continued(), 0);
  } finally { await r.close(); }
});

for (const change of ['reset', 'resource-deny', 'update', 'close']) {
  test(`an acknowledged ${change} retires registration waiters before a late inspection`, { timeout: 2000 }, async () => {
    const r = await inspectionRegistration(), { f } = r;
    try {
      let fresh;
      if (change === 'close') await f.policy.close();
      else if (change === 'reset') {
        await f.policy.reset(f.command(2)); await f.policy.release();
        fresh = freshAfterReset(f); await f.policy.apply(fresh);
      } else await f.policy.apply(f.command(2, change === 'resource-deny'
        ? { denials: [{ origin: r.origin, kind: 'PRIVATE_RESOURCE' }] } : {}));
      await r.observation;
      const calls = f.applies().length;
      r.release.resolve(); await r.request;
      assert.equal(f.applies().length, calls); assert.equal(f.continued(), 0); assert.equal(f.discarded(), 1);
      assert.equal(f.policy.failure, undefined);
      if (change !== 'close') {
        f.owner.pendingTargets = async () => [];
        const reply = await f.policy.pending(fresh?.binding ?? f.binding);
        assert.deepEqual(reply.intents, []); assert.equal(reply.capability.status, 'VERIFIED');
      }
      if (fresh) await assert.rejects(f.policy.pending(f.binding), /DOMAIN_STALE/);
    } finally { await r.close(); }
  });
}

for (const change of ['realm', 'owner-generation', 'expiry']) {
  test(`registration completion rechecks current ${change}`, { timeout: 2000 }, async () => {
    const r = await inspectionRegistration(), { f } = r;
    try {
      if (change === 'realm') f.owner.capability = { ...f.owner.capability, networkPolicyFingerprint: 'c'.repeat(64) };
      else if (change === 'owner-generation') f.owner.capability = { ...f.owner.capability, generation: randomUUID() };
      else f.advances(120_001);
      r.release.resolve();
      await assert.rejects(r.observation, /DOMAIN_UNVERIFIED/);
      assert.equal(f.applies().length, 1); assert.equal(f.continued(), 0);
    } finally { await r.close(); }
  });
}

test('registration completion does not rebase a stale native generation', { timeout: 2000 }, async () => {
  const r = await inspectionRegistration(), { f } = r;
  try {
    const current = { ...f.owner.targetAuthority, generation: randomUUID() };
    Object.defineProperty(f.owner, 'targetAuthority', { get: () => current });
    r.release.resolve(); await r.observation;
    const reply = await f.policy.pending(f.binding);
    assert.deepEqual(reply.intents.map(value => value.origin), [r.origin]);
    assert.equal(f.policy.failure, undefined); assert.equal(f.applies().length, 1); assert.equal(f.continued(), 0);
  } finally { await r.close(); }
});

test('a cancelled browser registration settles before asynchronous discard completes', { timeout: 2000 }, async () => {
  let current = true;
  const discard = deferred(), discarded = deferred();
  const r = await inspectionRegistration({ isCurrent: () => current,
    discard: async () => { discarded.resolve(); await discard.promise; } });
  try {
    current = false; r.release.resolve(); await discarded.promise;
    await assert.rejects(r.observation, /BROWSER_TARGET_POLICY_CONFLICT/);
    assert.equal(r.f.applies().length, 1); assert.equal(r.f.continued(), 0);
  } finally { discard.resolve(); await r.close(); }
});

test('a failed browser inspection cannot supply private correlation', { timeout: 2000 }, async () => {
  const r = await inspectionRegistration();
  try {
    r.release.resolve({ ...r.snapshot, addressSetFingerprint: 'invalid' });
    await assert.rejects(r.observation, /BROWSER_TARGET_POLICY_CONFLICT/);
    await r.request;
    assert.equal(r.f.applies().length, 1); assert.equal(r.f.continued(), 0); assert.equal(r.f.discarded(), 1);
  } finally { await r.close(); }
});

test('a private transport does not wait for another authority registration', { timeout: 2000 }, async () => {
  const f = fixture(), entered = deferred(), release = deferred();
  let request;
  try {
    await f.policy.apply(f.command());
    const inspect = f.owner.inspectTarget, other = 'http://other.fixture.invalid:8080';
    f.inspect(other, ['10.23.1.8'], ['PRIVATE']);
    f.owner.inspectTarget = async origin => {
      if (origin === other) { entered.resolve(); await release.promise; }
      return inspect(origin);
    };
    request = f.policy.request(f.request(other, 'PRIVATE_RESOURCE')); await entered.promise;
    f.owner.pendingTargets = async () => [f.pendingTarget('http://10.0.0.4:8080')];
    await assert.rejects(f.policy.observeNetwork(), /BROWSER_TARGET_POLICY_CONFLICT/);
    assert.equal(f.applies().length, 1); assert.equal(f.continued(), 0);
  } finally { release.resolve(); await f.policy.close(); await request; }
});

test('the registration snapshot excludes later requests even on the same authority', { timeout: 2000 }, async () => {
  const r = await inspectionRegistration(), lateEntered = deferred(), lateRelease = deferred();
  let late;
  try {
    r.f.owner.inspectTarget = async origin => {
      if (origin === r.transport) { lateEntered.resolve(); await lateRelease.promise; }
      return r.inspect(origin);
    };
    late = r.f.policy.request(r.f.request(r.transport, 'PRIVATE_RESOURCE'));
    await lateEntered.promise;
    r.release.resolve(); await r.observation;
    assert.equal(r.f.policy.failure, undefined); assert.equal(r.f.applies().length, 1); assert.equal(r.f.continued(), 0);
  } finally { await r.f.policy.close(); lateRelease.resolve(); await r.close(); await late; }
});

{
const unknown = 'https://unresolved.fixture.invalid:443';
const tick = () => new Promise(resolve => setImmediate(resolve));
const unresolved = (f, origin = unknown) => {
  f.inspect(origin, [], [], 'UNRESOLVED');
  return f.pendingTarget(origin);
};
const effects = f => structuredClone({ native: f.applies(), gate: f.gateApplies(), documents: f.documents(), resumed: f.continued() });

test('a denied unresolved-only transport leaves the current session and every permission unchanged', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const row = unresolved(f), beforeRow = structuredClone(row), before = effects(f);
    f.owner.pendingTargets = async () => [row];
    for (let i = 0; i < 2; i++) {
      const reply = await f.policy.pending(f.binding);
      assert.equal(reply.capability.status, 'VERIFIED');
      assert.deepEqual(reply.intents, []);
      assert.equal(f.policy.failure, undefined);
    }
    await f.policy.waitForApproval();
    assert.deepEqual(effects(f), before);
    assert.deepEqual(row, beforeRow, 'the native denied record is retained unchanged');
    assert.equal(f.closed(), false);
  } finally { await f.policy.close(); }
});

for (const scenario of [
  { name: 'approvable private', addresses: ['10.23.1.8'], classes: ['PRIVATE'], eligibility: 'APPROVABLE' },
  { name: 'public with malformed fingerprint', addresses: ['93.184.215.14'], classes: ['PUBLIC'], eligibility: 'APPROVABLE', row: value => ({ ...value, addressSetFingerprint: '0'.repeat(64) }) },
  { name: 'protected', addresses: ['169.254.169.254'], classes: ['HARD_DENY'], eligibility: 'HARD_DENY' },
  { name: 'unresolved with nonempty addresses', addresses: ['93.184.215.14'], classes: ['PUBLIC'], eligibility: 'UNRESOLVED' },
  { name: 'unresolved private marker', addresses: [], classes: [], eligibility: 'UNRESOLVED', inspect: value => ({ ...value, private: true }), row: value => ({ ...value, private: true }) },
  { name: 'malformed native fingerprint', addresses: [], classes: [], eligibility: 'UNRESOLVED', row: value => ({ ...value, addressSetFingerprint: '0'.repeat(64) }) },
  { name: 'malformed native private flag', addresses: [], classes: [], eligibility: 'UNRESOLVED', row: value => ({ ...value, private: 'false' }) },
  { name: 'malformed native generation', addresses: [], classes: [], eligibility: 'UNRESOLVED', row: value => ({ ...value, generation: 'invalid' }) },
]) {
  test(`${scenario.name} cannot use the unresolved-only fallback`, async () => {
    const f = fixture();
    try {
      await f.policy.apply(f.command());
      f.inspect(unknown, scenario.addresses, scenario.classes, scenario.eligibility);
      const inspect = f.owner.inspectTarget;
      if (scenario.inspect) f.owner.inspectTarget = async origin => scenario.inspect(await inspect(origin));
      const row = scenario.row?.(f.pendingTarget(unknown)) ?? f.pendingTarget(unknown);
      f.owner.pendingTargets = async () => [row];
      const before = effects(f);
      await assert.rejects(f.policy.pending(f.binding), /BROWSER_TARGET_POLICY_CONFLICT/);
      assert.deepEqual(effects(f), before);
    } finally { await f.policy.close(); }
  });
}

test('later eligible DNS cannot replace the denied native snapshot', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const row = unresolved(f), before = effects(f);
    f.owner.pendingTargets = async () => [row];
    await f.policy.pending(f.binding);
    f.inspect(unknown, ['93.184.215.14']);
    const beforeNative = structuredClone(f.applies());
    await f.policy.pending(f.binding);
    assert.deepEqual(f.applies(), beforeNative);
    assert.equal(f.policy.failure, undefined);
    assert.deepEqual(effects(f), before);
  } finally { await f.policy.close(); }
});

for (const kind of ['DOCUMENT', 'PRIVATE_RESOURCE']) {
  test(`same transport ${kind} intent with a different snapshot still rejects`, async () => {
    const f = fixture(), origin = 'http://unresolved.fixture.invalid:443';
    let request;
    try {
      await f.policy.apply(f.command());
      f.inspect(origin, ['10.23.1.8'], ['PRIVATE']);
      request = f.policy.request(f.request(origin, kind));
      await tick();
      const before = effects(f), row = unresolved(f);
      f.owner.pendingTargets = async () => [row];
      await assert.rejects(f.policy.pending(f.binding), /BROWSER_TARGET_POLICY_CONFLICT/);
      f.owner.pendingTargets = async () => [];
      const pending = await f.policy.pending(f.binding);
      assert.equal(pending.intents.length, 1);
      assert.equal(pending.intents[0].origin, origin);
      assert.deepEqual(pending.intents[0].addresses, ['10.23.1.8']);
      assert.deepEqual(effects(f), before);
    } finally { await f.policy.close(); await request; }
  });
}

test('a real unresolved browser purpose remains its own unresolved intent', async () => {
  const f = fixture(), origin = 'http://unresolved.fixture.invalid:443';
  try {
    await f.policy.apply(f.command());
    unresolved(f, origin);
    await f.policy.request(f.request(origin, 'PRIVATE_RESOURCE'));
    const row = unresolved(f), before = effects(f);
    f.owner.pendingTargets = async () => [row];
    const reply = await f.policy.pending(f.binding);
    assert.equal(reply.intents.length, 1);
    assert.equal(reply.intents[0].origin, origin);
    assert.equal(reply.intents[0].eligibility, 'UNRESOLVED');
    assert.equal(f.discarded(), 1);
    assert.deepEqual(effects(f), before);
  } finally { await f.policy.close(); }
});

test('a captured same-transport registration cannot become a fallback after cancellation', { timeout: 2000 }, async () => {
  const f = fixture(), origin = 'http://unresolved.fixture.invalid:443', entered = deferred(), release = deferred();
  let request, observation, current = true;
  try {
    await f.policy.apply(f.command());
    const row = unresolved(f);
    f.inspect(origin, ['10.23.1.8'], ['PRIVATE']);
    const inspect = f.owner.inspectTarget, snapshot = await inspect(origin);
    f.owner.inspectTarget = async value => {
      if (value === origin) { entered.resolve(); await release.promise; return snapshot; }
      return inspect(value);
    };
    request = f.policy.request(f.request(origin, 'PRIVATE_RESOURCE', { isCurrent: () => current }));
    await entered.promise;
    f.owner.pendingTargets = async () => [row];
    observation = f.policy.pending(f.binding);
    void observation.catch(() => {});
    await tick();
    current = false; release.resolve();
    await assert.rejects(observation, /BROWSER_TARGET_POLICY_CONFLICT/);
    await request;
    assert.equal(f.applies().length, 1);
    assert.equal(f.continued(), 0);
    assert.equal(f.discarded(), 1);
  } finally { release.resolve(); await f.policy.close(); await Promise.allSettled([request, observation]); }
});

test('an unrelated browser intent is preserved without becoming purpose for the denied row', async () => {
  const f = fixture(), origin = 'http://10.0.0.4:8080';
  let request;
  try {
    await f.policy.apply(f.command());
    request = f.policy.request(f.request(origin, 'PRIVATE_RESOURCE'));
    await tick();
    const before = effects(f), row = unresolved(f);
    f.owner.pendingTargets = async () => [row];
    const reply = await f.policy.pending(f.binding);
    assert.equal(reply.intents.length, 1);
    assert.equal(reply.intents[0].origin, origin);
    assert.equal(reply.intents[0].eligibility, 'APPROVABLE');
    assert.equal(f.policy.failure, undefined);
    assert.deepEqual(effects(f), before);
  } finally { await f.policy.close(); await request; }
});

test('the denied row never clears an existing session failure', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    f.policy.noteUnsupportedWebSocket('https://other.fixture.invalid:443');
    const row = unresolved(f), before = effects(f);
    f.owner.pendingTargets = async () => [row];
    const reply = await f.policy.pending(f.binding);
    assert.equal(f.policy.failure, 'BROWSER_TARGET_WEBSOCKET_UNSUPPORTED');
    assert.equal(reply.intents.length, 1);
    assert.equal(reply.intents[0].eligibility, 'HARD_DENY');
    assert.deepEqual(effects(f), before);
  } finally { await f.policy.close(); }
});

test('unattended unresolved failure remains unchanged', async () => {
  const f = fixture({ executionMode: 'UNATTENDED' });
  try {
    await f.policy.apply(f.command());
    const row = unresolved(f), before = effects(f);
    f.owner.pendingTargets = async () => [row];
    assert.deepEqual((await f.policy.pending(f.binding)).intents, []);
    assert.equal(f.policy.failure, 'BROWSER_TARGET_DNS_UNRESOLVED');
    await assert.rejects(f.policy.waitForApproval(), /BROWSER_TARGET_DNS_UNRESOLVED/);
    assert.deepEqual(effects(f), before);
  } finally { await f.policy.close(); }
});

test('expired bindings reject before the new classification', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const row = unresolved(f), before = effects(f);
    f.owner.pendingTargets = async () => [row];
    f.advances(120_001);
    await assert.rejects(f.policy.pending(f.binding), /DOMAIN_EXPIRED/);
    assert.deepEqual(effects(f), before);
  } finally { await f.policy.close(); }
});

test('a concurrent revision retires the old observation before classification', async () => {
    const f = fixture(), entered = deferred(), release = deferred();
    let observation;
    try {
      await f.policy.apply(f.command());
      const row = unresolved(f), inspect = f.owner.inspectTarget;
      f.owner.inspectTarget = async origin => {
        if (origin === unknown) { entered.resolve(); await release.promise; }
        return inspect(origin);
      };
      f.owner.pendingTargets = async () => [row];
      observation = f.policy.pending(f.binding);
      await entered.promise;
      await f.policy.apply(f.command(2));
      release.resolve(); await observation;
      assert.equal(f.policy.failure, undefined);
      assert.equal(f.continued(), 0);
    } finally { release.resolve(); await f.policy.close(); await Promise.allSettled([observation]); }
});

test('reset and fresh binding cannot adopt a denied row from the old native epoch', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const row = unresolved(f);
    await f.policy.reset(f.command(2));
    await assert.rejects(f.policy.pending(f.binding), /DOMAIN_STALE/);
    await f.policy.release();
    const fresh = freshAfterReset(f); await f.policy.apply(fresh);
    const before = effects(f);
    f.owner.pendingTargets = async () => [row];
    assert.deepEqual((await f.policy.pending(fresh.binding)).intents, []);
    assert.equal(f.policy.failure, undefined);
    assert.deepEqual(effects(f), before);
  } finally { await f.policy.close(); }
});
}

for (const [name, addresses, classes, eligibility] of [
  ['public rotation', ['93.184.215.15'], ['PUBLIC'], 'APPROVABLE'],
  ['private rebinding', ['10.23.1.8'], ['PRIVATE'], 'APPROVABLE'],
  ['metadata rebinding', ['169.254.169.254'], ['HARD_DENY'], 'HARD_DENY'],
  ['temporary DNS failure', [], [], 'UNRESOLVED'],
]) {
  for (const document of [false, true]) test(`stale denied native snapshot cannot grant or terminate the session: ${name} (${document ? 'document' : 'unknown'})`, async () => {
    const f = fixture({ root: 'https://root.example:443' }), origin = document ? f.root : 'https://cdn.example:443';
    f.inspect(f.root, ['93.184.215.14']);
    try {
      await f.policy.apply(f.command());
      const row = f.pendingTarget(origin), old = structuredClone(row);
      const effects = () => structuredClone([f.applies(), f.gateApplies(), f.documents(), f.continued()]);
      const before = effects();
      f.inspect(origin, addresses, classes, eligibility);
      f.owner.pendingTargets = async () => [row];
      for (let i = 0; i < 2; i++) {
        const pending = await f.policy.pending(f.binding);
        assert.deepEqual(pending.intents, []);
        assert.equal(pending.capability.status, 'VERIFIED');
      }
      assert.deepEqual(effects(), before);
      assert.deepEqual(row, old);
      assert.equal(f.policy.failure, undefined);
      assert.equal(f.closed(), false);
      assert.equal(f.policy.allows(origin), document);
    } finally { await f.policy.close(); }
  });
}

for (const scenario of ['public-background', 'unresolved-background', 'stale-snapshot']) {
  test(`repeated refused ${scenario} observation consumes one inspection without granting`, async () => {
    const f = fixture(), origin = 'https://cdn.example:443';
    try {
      await f.policy.apply(f.command());
      if (scenario === 'unresolved-background') f.inspect(origin, [], [], 'UNRESOLVED');
      let row = f.pendingTarget(origin);
      if (scenario === 'stale-snapshot') f.inspect(origin, ['93.184.215.15']);
      f.owner.pendingTargets = async () => [row];
      let calls = 0;
      const inspect = f.owner.inspectTarget;
      f.owner.inspectTarget = async value => { calls++; return inspect(value); };
      const before = structuredClone([f.applies(), f.gateApplies(), f.documents(), f.continued()]);
      for (let i = 0; i < 300; i++) assert.deepEqual((await f.policy.pending(f.binding)).intents, []);
      assert.equal(calls, 1);
      assert.deepEqual([f.applies(), f.gateApplies(), f.documents(), f.continued()], before);
      row = { ...row, intentId: randomUUID() };
      await f.policy.pending(f.binding);
      assert.equal(calls, 2, 'a new native refusal is inspected');
      const sameIntent = row.intentId;
      f.inspect(origin, ['93.184.215.16']);
      row = { ...f.pendingTarget(origin), intentId: sameIntent };
      await f.policy.pending(f.binding);
      assert.equal(calls, 3, 'a changed snapshot with the same id is inspected');
      row = { ...row, private: 'false' };
      await assert.rejects(f.policy.pending(f.binding), /BROWSER_TARGET_POLICY_CONFLICT/);
      assert.equal(calls, 3, 'cached observations never bypass metadata validation');
    } finally { await f.policy.close(); }
  });
}

test('ignored background observation cannot suppress a real document request or its ALLOW-time DNS check', async () => {
  const f = fixture(), origin = 'https://cdn.example:443';
  let hold;
  try {
    await f.policy.apply(f.command());
    const row = f.pendingTarget(origin);
    f.owner.pendingTargets = async () => [row];
    await f.policy.pending(f.binding);
    let calls = 0;
    const inspect = f.owner.inspectTarget;
    f.owner.inspectTarget = async value => { calls++; return inspect(value); };
    hold = f.policy.request(f.request(origin, 'DOCUMENT'));
    await new Promise(resolve => setImmediate(resolve));
    const pending = await f.policy.pending(f.binding), intent = pending.intents[0];
    assert.equal(calls, 1);
    assert.equal(intent.origin, origin);
    const grant = { origin, addresses: intent.addresses, private: false };
    f.inspect(origin, ['10.23.1.8'], ['PRIVATE']);
    const reply = await f.policy.apply(f.command(2, { intentId: intent.intentId, intentDecision: 'ALLOW',
      allowlist: [f.root, origin], documentGrants: [grant],
      targetPolicy: { protocol: 'managed-target-v1', binding: f.targetBinding, grants: [grant] } }));
    assert.equal(reply.status, 'STALE_INTENT');
    assert.equal(calls, 2, 'ALLOW always resolves again');
    assert.equal(f.continued(), 0);
    assert.equal(f.policy.allows(origin), false);
    assert.equal(f.applies().length, 1);
  } finally { await f.policy.close(); await hold; }
});


test('revoking a remembered document grant keeps public resources separate and blocks new documents', async () => {
  const origin = 'https://cdn.example:443';
  const grant = { origin, addresses: ['93.184.215.14'], private: false };
  const f = fixture({ grants: [grant] });
  try {
    await f.policy.apply(f.command(1, { allowlist: [f.root, origin] }));
    assert.equal(f.policy.allows(`${origin}/first`), true);
    await f.policy.request(f.request(origin, 'PRIVATE_RESOURCE'));
    const before = f.continued();
    await f.policy.apply(f.command(2, {
      epoch: { ...f.command().epoch, permanent: '1' },
      documentGrants: [],
      targetPolicy: { protocol: 'managed-target-v1', binding: f.targetBinding, grants: [] },
    }));
    assert.deepEqual(f.documents().at(-1), [f.root]);
    assert.equal(f.policy.allows(`${origin}/second`), false);
    const hold = f.policy.request(f.request(origin));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.continued(), before);
    assert.equal((await f.policy.pending(f.binding)).intents.some(intent => intent.origin === origin && intent.kind === 'DOCUMENT'), true);
    await f.policy.close();
    await hold;
  } finally { await f.policy.close(); }
});


test('trusted execution mode is immutable for login handoff admission', () => {
  const f = fixture({ executionMode: 'UNATTENDED' });
  assert.equal(f.policy.executionMode, 'UNATTENDED');
  assert.throws(() => { f.policy.executionMode = 'INTERACTIVE'; }, TypeError);
  assert.equal(fixture().policy.executionMode, 'INTERACTIVE');
});


test('DNS inspection failure is visible before native discard rejects navigation', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    f.owner.inspectTarget = async () => { throw new Error('fixture_dns_failure'); };
    let failureAtDiscard, discarded = 0;
    await f.policy.request(f.request(f.root, 'DOCUMENT', { discard: async () => {
      failureAtDiscard = f.policy.failure;
      discarded++;
      await Promise.resolve();
    } }));
    assert.equal(failureAtDiscard, 'BROWSER_TARGET_DNS_UNRESOLVED');
    assert.equal(discarded, 1);
    assert.equal(f.continued(), 0);
    assert.equal(f.policy.failure, 'BROWSER_TARGET_DNS_UNRESOLVED');
  } finally { await f.policy.close(); }
});


test('inspect exception diagnostics are fixed enums visible before discard', async () => {
  for (const code of ['BROWSER_EGRESS_TARGET_UNCONFIRMED', 'BROWSER_EGRESS_TARGET_REJECTED',
    'BROWSER_EGRESS_TARGET_STALE', 'BROWSER_EGRESS_CLOSED', 'BROWSER_EGRESS_LAUNCH_FAILED',
    'TARGET_POLICY_INVALID', 'DOMAIN_UNVERIFIED', 'private-value.example', undefined]) {
    const f = fixture();
    try {
      assert.equal(f.policy.failureDiagnostic, undefined);
      await f.policy.apply(f.command());
      f.owner.inspectTarget = async () => { throw Object.assign(new Error('private-message.example'), { code }); };
      let observed;
      await f.policy.request(f.request(f.root, 'DOCUMENT', { discard: () => { observed = f.policy.failureDiagnostic; } }));
      assert.equal(observed, code === undefined || code === 'private-value.example' ? 'UNKNOWN' : code);
      assert.equal(f.policy.failure, 'BROWSER_TARGET_DNS_UNRESOLVED');
      assert.equal(f.continued(), 0);
    } finally { await f.policy.close(); }
  }
});

test('policy failure boundaries emit only their fixed diagnostic stage', async () => {
  const { mkdtemp, readdir, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const previous = process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR;
  const directory = await mkdtemp(join(tmpdir(), 'hb-policy-stage-'));
  process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR = directory;
  try {
    for (const stage of ['GATE_APPLY', 'OWNER_APPLY', 'NATIVE_APPLY', 'REQUEST_INSPECT']) {
      const f = fixture();
      const reject = async () => { throw Object.assign(new Error('sensitive-origin.example'), { code: 'DOMAIN_UNVERIFIED' }); };
      try {
        if (stage === 'REQUEST_INSPECT') {
          await f.policy.apply(f.command());
          f.owner.inspectTarget = reject;
          await f.policy.request(f.request(f.root));
          assert.equal(f.policy.failure, 'BROWSER_TARGET_DNS_UNRESOLVED');
        } else {
          if (stage === 'GATE_APPLY') f.gate.applyTargetPolicy = reject;
          if (stage === 'OWNER_APPLY') f.owner.applyTargetPolicy = reject;
          if (stage === 'NATIVE_APPLY') f.native.apply = reject;
          await assert.rejects(f.policy.apply(f.command()), { code: 'DOMAIN_UNVERIFIED' });
        }
        assert.equal(f.continued(), 0);
      } finally { await f.policy.close(); }
    }
    const files = (await readdir(directory)).filter(name => name.startsWith('target-policy-diagnostics-'));
    const rows = await Promise.all(files.map(async file => JSON.parse(await readFile(join(directory, file), 'utf8'))));
    assert.deepEqual(rows.map(row => row.stage).sort(), ['GATE_APPLY', 'NATIVE_APPLY', 'OWNER_APPLY', 'REQUEST_INSPECT']);
    assert(rows.every(row => row.code === 'DOMAIN_UNVERIFIED'));
  } finally {
    if (previous === undefined) delete process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR;
    else process.env.HERTZBEAT_BROWSER_ARTIFACT_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
});


test('pending intent leaves one second of cross-host margin without extending root authority', async () => {
  for (const lifetimeMs of [120_000, 10_000]) {
    const hostNow = Date.now();
    const f = fixture({ clockOffsetMs: 500, lifetimeMs });
    try {
      await f.policy.apply(f.command());
      const hold = f.policy.request(f.request('http://10.0.0.4:8080', 'PRIVATE_RESOURCE'));
      await new Promise(resolve => setImmediate(resolve));
      const [intent] = (await f.policy.pending(f.binding)).intents;
      assert(intent);
      assert.equal(intent.expiresAt, Math.min(f.binding.deadline, intent.observedAt + 59_000));
      assert(intent.expiresAt <= hostNow + 60_000);
      assert.equal(f.continued(), 0);
      f.advances(59_001);
      if (lifetimeMs > 60_000) assert.deepEqual((await f.policy.pending(f.binding)).intents, []);
      else await assert.rejects(f.policy.pending(f.binding), /DOMAIN_EXPIRED/);
      await f.policy.close(); await hold;
      assert.equal(f.continued(), 0);
    } finally { await f.policy.close(); }
  }
});

for (const eligibility of ['APPROVABLE', 'UNRESOLVED']) {
  test(`explicit ${eligibility} resource denial completes approval wait without authorizing retries`, async () => {
    const f = fixture(), origin = 'http://10.0.0.4:8080';
    try {
      await f.policy.apply(f.command());
      if (eligibility === 'UNRESOLVED') f.inspect(origin, [], [], 'UNRESOLVED');
      const request = f.policy.request(f.request(origin, 'PRIVATE_RESOURCE', { resourceType: 'xhr' }));
      await new Promise(resolve => setImmediate(resolve));
      const intent = (await f.policy.pending(f.binding)).intents[0];
      const waiting = f.policy.waitForApproval();
      // Attach immediately so the old global-failure behavior is asserted, not unhandled.
      const settled = waiting.then(() => 'continued', error => error.code);
      await new Promise(resolve => setImmediate(resolve));
      await f.policy.apply(f.command(2, { intentId: intent.intentId, intentDecision: 'DENY' }));
      await request;
      assert.equal(await settled, 'continued');
      assert.equal(f.policy.failure, undefined);
      assert.equal(f.policy.allows(f.root), true);
      assert.equal(f.continued(), 0);
      assert.equal(f.discarded(), 1);
      f.inspect(origin, ['93.184.215.14'], ['PUBLIC']);
      await f.policy.request(f.request(origin, 'PRIVATE_RESOURCE', { resourceType: 'xhr' }));
      assert.equal(f.continued(), 0); assert.equal(f.discarded(), 2);
      assert.deepEqual((await f.policy.pending(f.binding)).intents, []);
      await f.policy.waitForApproval();
    } finally { await f.policy.close(); }
  });
}
test('explicit document denial still fails the navigation approval wait', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const request = f.policy.request(f.request('http://10.0.0.4:8080', 'DOCUMENT'));
    await new Promise(resolve => setImmediate(resolve));
    const intent = (await f.policy.pending(f.binding)).intents[0];
    await f.policy.apply(f.command(2, { intentId: intent.intentId, intentDecision: 'DENY' })); await request;
    await assert.rejects(f.policy.waitForApproval(), /BROWSER_TARGET_AUTHORIZATION_REQUIRED/);
    assert.equal(f.continued(), 0); assert.equal(f.discarded(), 1);
  } finally { await f.policy.close(); }
});

test('resource denial cannot clear an already failed document or revive unknown request kinds', async () => {
  const f = fixture(), origin = 'http://10.0.0.4:8080';
  try {
    await f.policy.apply(f.command());
    const doc = f.policy.request(f.request(origin, 'DOCUMENT', { navigation: 'REDIRECT' }));
    const resource = f.policy.request(f.request(origin, 'PRIVATE_RESOURCE', { resourceType: 'xhr' }));
    await new Promise(resolve => setImmediate(resolve));
    const intents = (await f.policy.pending(f.binding)).intents;
    const document = intents.find(value => value.kind === 'DOCUMENT');
    const xhr = intents.find(value => value.kind === 'PRIVATE_RESOURCE');
    await f.policy.apply(f.command(2, { intentId: document.intentId, intentDecision: 'DENY' })); await doc;
    await f.policy.apply(f.command(3, { intentId: xhr.intentId, intentDecision: 'DENY' })); await resource;
    await assert.rejects(f.policy.waitForApproval(), /BROWSER_TARGET_AUTHORIZATION_REQUIRED/);
    await f.policy.request(f.request(origin, 'UNKNOWN'));
    assert.equal(f.continued(), 0); assert.equal(f.discarded(), 3);
  } finally { await f.policy.close(); }
});
test('resource denial requires a valid native acknowledgement before approval wait can continue', async () => {
  const f = fixture();
  try {
    await f.policy.apply(f.command());
    const request = f.policy.request(f.request('http://10.0.0.4:8080', 'PRIVATE_RESOURCE'));
    await new Promise(resolve => setImmediate(resolve));
    const intent = (await f.policy.pending(f.binding)).intents[0];
    f.owner.applyTargetPolicy = async () => { throw Object.assign(new Error('DOMAIN_UNVERIFIED'), { code: 'DOMAIN_UNVERIFIED' }); };
    await assert.rejects(f.policy.apply(f.command(2, { intentId: intent.intentId, intentDecision: 'DENY' })), /DOMAIN_UNVERIFIED/);
    await request;
    await assert.rejects(f.policy.waitForApproval());
    assert.equal(f.continued(), 0);
  } finally { await f.policy.close(); }
});
