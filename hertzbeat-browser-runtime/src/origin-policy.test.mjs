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
import { documentOrigin, OriginPolicySession } from './origin-policy.mjs';

const binding = () => ({ leaseId: randomUUID(), contextId: randomUUID(), deadline: 200_000 });
function fixture() {
  let now = 100_000, listener, paused, nativeCalls = 0, resumed = 0, current = true, closed = 0;
  const page = {};
  const owner = { capability: Object.freeze({ provider: 'linux-namespace-smokescreen', mode: 'namespace',
    generation: randomUUID(), networkPolicyFingerprint: 'a'.repeat(64), status: 'VERIFIED' }), close: async () => { closed++; } };
  const native = { apply: async () => { nativeCalls++; await paused; }, observe: fn => { listener = fn; }, close: async () => {} };
  const policy = new OriginPolicySession({ native, owner, deadline: 200_000, now: () => now });
  return { policy, owner, page, bind: binding(), emit: (navigation = 'TOP') => listener({ page, origin: 'https://example.test:443', navigation,
    identity: {}, isCurrent: () => current, resume: async () => { resumed++; }, discard: () => {} }),
    advance: value => { now = value; }, current: value => { current = value; }, closes: () => closed,
    pause: value => { paused = value; }, calls: () => nativeCalls, resumes: () => resumed };
}
const epoch = () => ({ bindingId: randomUUID(), permanent: '0', session: '0' });
function apply(f, seq = 1) { return { binding: f.bind, seq, nonce: randomUUID(), epoch: epoch(), intentId: null, allowlist: [] }; }

test('document identity has explicit ports, one DNS-root alias and normalized IPv6; grants reject URL material', () => {
  assert.equal(documentOrigin('https://EXAMPLE.test./private?code=fixture'), 'https://example.test:443');
  assert.equal(documentOrigin('https://example.test:443'), documentOrigin('https://example.test.:443'));
  assert.equal(documentOrigin('https://[2001:0db8:0:0::1]:443'), 'https://[2001:db8::1]:443');
  for (const invalid of ['file:///tmp/a', 'https://user:pass@example.test', 'https://example.test/path', 'https://example.test?code=x',
    'https://example.test..:443', 'https://a..test:443', 'https://bücher.test:443', 'http://0x7f000001:80', 'http://127.1:80']) {
    assert.throws(() => documentOrigin(invalid, true), /DOMAIN_INVALID/);
  }
});

test('startup approval requires a retained current main-page intent and verified native ownership', async () => {
  const f = fixture();
  assert.equal(f.policy.approvalPending(f.page), false);
  await f.policy.apply(apply(f));
  f.emit('FRAME');f.emit('POPUP');
  assert.equal(f.policy.approvalPending(f.page), false);
  f.emit('REDIRECT');
  assert.equal(f.policy.approvalPending(f.page), true);
  assert.equal(f.policy.approvalPending({}), false);
  f.current(false);assert.equal(f.policy.approvalPending(f.page), false);
  f.current(true);f.emit();
  f.owner.capability = { ...f.owner.capability, status: 'UNVERIFIED' };
  assert.equal(f.policy.approvalPending(f.page), false);
  f.owner.capability = { ...f.owner.capability, status: 'VERIFIED' };
  f.advance(160_000);assert.equal(f.policy.approvalPending(f.page), false);
});

test('only acknowledged policy is verified; pending IDs expire without polling renewal', async () => {
  const f = fixture();assert.equal(f.policy.capability.status, 'UNVERIFIED');
  await f.policy.apply(apply(f));f.emit();
  const first = f.policy.pending(f.bind);assert.equal(first.intents.length, 1);
  assert.equal(first.intents[0].expiresAt, 160_000);assert.equal(first.capability.status, 'VERIFIED');
  assert.equal(JSON.stringify(first).includes('code='), false);
  f.advance(159_999);assert.equal(f.policy.pending(f.bind).intents[0].expiresAt, 160_000);
  f.advance(160_000);assert.deepEqual(f.policy.pending(f.bind).intents, []);
});

test('in-flight native ACK preserves unchanged origins and immediately fences removed and unacknowledged origins', async () => {
  const f = fixture(), initial = apply(f);initial.allowlist = ['https://example.test:443'];
  await f.policy.apply(initial);
  let finish;f.pause(new Promise(resolve => { finish = resolve; }));
  const adding = f.policy.apply({ ...initial, seq: 2, nonce: randomUUID(), allowlist: [...initial.allowlist, 'https://new.test:443'] });
  assert.equal(f.policy.capability.status, 'UNVERIFIED');
  assert.equal(f.policy.allows('https://example.test/known'), true);
  assert.equal(f.policy.allows('https://new.test/not-acknowledged'), false);
  finish();await adding;assert.equal(f.policy.allows('https://new.test/acknowledged'), true);
  f.pause(new Promise(resolve => { finish = resolve; }));
  const removing = f.policy.apply({ ...initial, seq: 3, nonce: randomUUID(), allowlist: ['https://new.test:443'] });
  assert.equal(f.policy.capability.status, 'UNVERIFIED');
  assert.equal(f.policy.allows('https://example.test/removed'), false);
  assert.equal(f.policy.allows('https://new.test/unchanged'), true);
  finish();await removing;
});

test('matching retries return cached ACK and never repeat continuation or native mutation', async () => {
  const f = fixture();const initial = apply(f);await f.policy.apply(initial);f.emit();
  const intent = f.policy.pending(f.bind).intents[0];
  const command = { ...apply(f, 2), epoch: initial.epoch, intentId: intent.intentId, allowlist: ['https://example.test:443'] };
  const reply = await f.policy.apply(command);assert.equal(reply.status, 'APPLIED');assert.equal(f.resumes(), 1);
  assert.deepEqual(await f.policy.apply(command), reply);assert.equal(f.calls(), 2);assert.equal(f.resumes(), 1);
  await assert.rejects(f.policy.apply({ ...command, nonce: randomUUID() }), /DOMAIN_STALE/);
});

test('reset during an in-flight grant invalidates continuation; native failure never reports verified', async () => {
  const f = fixture();const initial = apply(f);await f.policy.apply(initial);f.emit();
  const intent = f.policy.pending(f.bind).intents[0];let finish;
  f.pause(new Promise(resolve => { finish = resolve; }));
  const grant = f.policy.apply({ ...apply(f, 2), epoch: initial.epoch, intentId: intent.intentId, allowlist: [intent.origin] });
  f.pause(undefined);const reset = f.policy.reset({ ...apply(f, 3), epoch: initial.epoch });finish();
  await assert.rejects(grant, /DOMAIN_STALE/);await reset;assert.equal(f.resumes(), 0);
  assert.deepEqual(f.policy.pending(f.bind).intents, []);
  assert.equal(f.policy.allows('https://example.test/revoked'), false);
});

test('release revokes every document origin before permitting a new owner binding', async () => {
  const f = fixture();await f.policy.apply({ ...apply(f), allowlist: ['https://example.test:443'] });const old = f.bind;
  assert.equal(f.policy.allows('https://example.test/allowed'), true);
  await f.policy.release();assert.deepEqual(f.policy.pending({ ...old, contextId: randomUUID() }).intents, []);
  assert.equal(f.policy.allows('https://example.test/released'), false);
  assert.throws(() => f.policy.pending(old), /DOMAIN_STALE/);
});

test('failed native updates and release during ACK cannot restore an earlier allowlist', async () => {
  for (const action of ['failure', 'release']) {
    const f = fixture(), initial = { ...apply(f), allowlist: ['https://example.test:443'] };
    await f.policy.apply(initial);
    let finish;f.pause(new Promise((resolve, reject) => { finish = action === 'failure' ? reject : resolve; }));
    const grant = f.policy.apply({ ...initial, seq: 2, nonce: randomUUID(), allowlist: [...initial.allowlist, 'https://new.test:443'] });
    const rejected = assert.rejects(grant, action === 'failure' ? /DOMAIN_APPLY_FAILED/ : /DOMAIN_STALE/);
    if (action === 'release') { f.pause(undefined);await f.policy.release(); }
    finish(new Error('native failure'));await rejected;
    assert.equal(f.policy.allows('https://example.test/old'), false);
    assert.equal(f.policy.allows('https://new.test/new'), false);
  }
});

test('higher sequence cannot revive older policy epochs, including permanent epochs across ownership changes', async () => {
  const f = fixture(), initial = apply(f);initial.epoch.permanent = '9007199254740993';initial.epoch.session = '3';
  await f.policy.apply(initial);
  await assert.rejects(f.policy.apply({ ...initial, seq: 2, nonce: randomUUID(), epoch: { ...initial.epoch, session: '2' } }), /DOMAIN_STALE/);
  await assert.rejects(f.policy.apply({ ...initial, seq: 2, nonce: randomUUID(), epoch: { ...initial.epoch, permanent: '9007199254740992' } }), /DOMAIN_STALE/);
  await f.policy.release();f.bind = { ...f.bind, contextId: randomUUID() };
  await assert.rejects(f.policy.apply({ ...apply(f, 2), epoch: { ...epoch(), permanent: '9007199254740992' } }), /DOMAIN_STALE/);
  assert.equal(f.calls(), 2);
});

test('cached receipts cannot return a dead namespace generation as verified', async () => {
  const f = fixture(), command = apply(f);await f.policy.apply(command);
  f.owner.capability = Object.freeze({ ...f.owner.capability, status: 'UNVERIFIED' });
  await assert.rejects(f.policy.apply(command), /DOMAIN_UNVERIFIED/);
  assert.equal(f.policy.capability.status, 'UNVERIFIED');
});

test('known cancelled or expired intents receive a safe negative receipt without changing policy or closing the scope', async () => {
  for (const reason of ['back', 'closed-popup', 'expiry']) {
    const f = fixture(), initial = apply(f);await f.policy.apply(initial);f.emit();
    const intent = f.policy.pending(f.bind).intents[0];
    if (reason === 'expiry') f.advance(160_000);else f.current(false);
    const command = { ...apply(f, 2), epoch: initial.epoch, intentId: intent.intentId, allowlist: [intent.origin] };
    const reply = await f.policy.apply(command);
    assert.equal(reply.status, 'STALE_INTENT');assert.equal(reply.capability.status, 'VERIFIED');
    assert.equal(f.calls(), 1);assert.equal(f.resumes(), 0);assert.equal(f.closes(), 0);
    assert.deepEqual(await f.policy.apply(command), reply);
    await assert.rejects(f.policy.apply({ ...command, seq: 3, nonce: randomUUID(), intentId: randomUUID() }), /DOMAIN_INVALID/);
  }
});

test('cancellation during native ACK is pure policy sync and never returns to the old target', async () => {
  for (const reason of ['back', 'closed-popup', 'expiry']) {
    const f = fixture(), initial = apply(f);await f.policy.apply(initial);f.emit();
    const intent = f.policy.pending(f.bind).intents[0];let finish;
    f.pause(new Promise(resolve => { finish = resolve; }));
    const command = { ...apply(f, 2), epoch: initial.epoch, intentId: intent.intentId, allowlist: [intent.origin] };
    const pending = f.policy.apply(command);
    if (reason === 'expiry') f.advance(160_000);else f.current(false);
    finish();const reply = await pending;
    assert.equal(reply.status, 'SYNCED');assert.equal(reply.capability.status, 'VERIFIED');
    assert.equal(f.calls(), 2);assert.equal(f.resumes(), 0);assert.equal(f.closes(), 0);
    assert.deepEqual(await f.policy.apply(command), reply);
  }
});
