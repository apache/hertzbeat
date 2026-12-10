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
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { registerHooks } from 'node:module';
import { dirname } from 'node:path';
import { PassThrough } from 'node:stream';
import { before, beforeEach, test } from 'node:test';
import { inspect } from 'node:util';
import { pendingResetProtocol, targetAddressSetFingerprint } from './egress-target-policy.mjs';
export { egressFailure, targetCommandTimeout } from './browser-egress.mjs';

const protocol = 'managed-target-v1';
const origin = 'https://www.selenium.dev:443';
const hash = 'a'.repeat(64);
const localAddresses = ['127.0.0.1', '::1'];
const grant = { origin, addresses: ['1.1.1.1'], private: false };
const unavailable = { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' };
const denied = { code: 'BROWSER_EGRESS_TARGET_REJECTED' };
const closed = { code: 'BROWSER_EGRESS_CLOSED' };
let openBrowserStdioProxy, peer;

// Substitute only the two process boundaries. The owner, DNS lifecycle, timers, queue and policy validators are real.
before(async () => {
  const url = new URL('./browser-stdio-proxy.mjs', import.meta.url).href;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (context.parentURL === url && ['node:child_process', './browser-egress.mjs'].includes(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(specifier, context);
  } });
  try { ({ openBrowserStdioProxy } = await import(url)); } finally { hooks.deregister(); }
});
beforeEach(() => {
  peer = { commands: [], kills: [], reply: (_command, ack) => ack, hello: {
    type: 'browserProxy', protocol, port: 4242, username: 'hertzbeat', password: 'A'.repeat(26),
  } };
});
export async function readNativeTargetCapabilities() { return { pendingResetProtocol, networkRealmSha256: hash, protectedLocalAddresses: localAddresses }; }
export function spawn(binary, args, options) {
  peer.launch = { binary, args, options };
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  let generation;
  const exit = () => {
    if (peer.exited) return;
    peer.exited = true;
    child.stdout.end();
    child.emit('exit', 0, null);
    child.emit('close', 0, null);
  };
  peer.exit = exit;
  peer.losePipe = async () => {
    const finished = once(child.stdout, 'close');
    child.stdout.destroy();
    await finished;
  };
  child.kill = signal => { peer.kills.push(signal); if (!peer.unreapable) exit(); };
  child.stdin.on('end', () => { if (!peer.ignoreEof) exit(); });
  child.stdin.on('data', chunk => {
    const command = JSON.parse(chunk);
    peer.commands.push(command);
    const ack = { protocol, id: command.id, networkRealmSha256: hash };
    if (command.type === 'apply') {
      generation = randomUUID();
      Object.assign(ack, { applied: true, binding: command.policy.binding, revision: command.policy.binding.revision,
        generation, authorityFingerprint: hash, closedOrigins: command.revokeOrigins });
      if (command.pendingReset) {
        const armed = command.pendingReset.phase === 'ARM';
        ack.pendingReset = { protocol: pendingResetProtocol, phase: armed ? 'ARMED' : 'CONSUMED',
          generation: armed ? generation : command.pendingReset.generation, revision: armed ? ack.revision : command.expectedRevision };
      }
    } else if (command.type === 'pending') {
      ack.targets = [];
    } else {
      ack.target = { ...grant, generation, port: 443, eligibility: 'APPROVABLE', addressClasses: ['PUBLIC'],
        addressSetFingerprint: targetAddressSetFingerprint(grant.addresses) };
    }
    const reply = peer.reply(command, ack);
    if (reply) child.stdout.write(Buffer.isBuffer(reply) ? reply : JSON.stringify(reply) + '\n');
  });
  if (peer.hello) child.stdout.write(JSON.stringify(peer.hello) + '\n');
  return child;
}
function policy() {
  return { protocol, binding: { principal: 'owner', workspace: 'test', rootFlowId: 'flow', targetId: 'target',
    collectorZone: 'test', browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 30_000 }, grants: [],
    dns: { version: 'owner-doh-udp-v1', views: [] },
  };
}
const open = (targetPolicy, register) => openBrowserStdioProxy({ binary: process.execPath, targetPolicy, register });
const revision = (initial, value, grants = []) => ({
  protocol, binding: { ...initial.binding, revision: value }, grants,
});
const reset = (phase, authority) => ({ expectedRevision: authority.revision, pendingReset: { phase, generation: authority.generation } });

test('stdio owner returns native ARM/CUTOVER receipts, stable realm and pending observations', async t => {
  const initial = policy(), owner = await open(initial);
  t.after(() => owner.close());
  assert.equal(owner.pendingResetProtocol, pendingResetProtocol);
  const identity = owner.proxyIdentity;
  const first = await owner.applyTargetPolicy(revision(initial, '1', [grant]));
  const armed = await owner.applyTargetPolicy(revision(initial, '2'), { ...reset('ARM', first), revokeOrigins: [origin] });
  assert.deepEqual(armed.pendingReset, { protocol: pendingResetProtocol, phase: 'ARMED', generation: armed.generation, revision: '2' });
  assert.deepEqual(armed.closedOrigins, [origin]);
  const consumed = await owner.applyTargetPolicy(revision(initial, '3', [grant]), reset('CUTOVER', armed));
  assert.deepEqual(consumed.pendingReset, { ...armed.pendingReset, phase: 'CONSUMED' });
  for (const ack of [first, armed, consumed]) assert.equal(ack.networkPolicyFingerprint, identity.networkRealmSha256);
  assert.equal(owner.proxyIdentity, identity);
  assert.deepEqual(await owner.pendingTargets(), []);
  assert.equal(peer.commands.at(-1).type, 'pending');
  assert.equal(owner.capability, undefined);
  await owner.close();
  assert.equal(owner.pendingResetProtocol, undefined);
  await assert.rejects(owner.pendingTargets(), closed);
});

test('stale reset requests stay off the wire and queued reset options are captured on entry', async t => {
  const initial = policy(), owner = await open(initial);
  t.after(() => owner.close());
  const first = await owner.applyTargetPolicy(revision(initial, '1', [grant]));
  const next = revision(initial, '2');
  const stale = { code: 'BROWSER_EGRESS_TARGET_STALE' };
  await assert.rejects(owner.applyTargetPolicy(next, reset('ARM', { ...first, generation: randomUUID() })), stale);
  await assert.rejects(owner.applyTargetPolicy(revision(initial, '3'), reset('ARM', { ...first, revision: '2' })), stale);
  await assert.rejects(owner.applyTargetPolicy(next, reset('ARM', { ...first, revision: '2' })), denied);
  await assert.rejects(owner.applyTargetPolicy(next, { expectedRevision: '1' }), denied);
  assert.equal(peer.commands.length, 2);
  const options = { ...reset('ARM', first), revokeOrigins: [origin] };
  const inspecting = owner.inspectTarget(origin);
  const applying = owner.applyTargetPolicy(next, options);
  options.revokeOrigins.length = 0;
  options.pendingReset.generation = randomUUID();
  options.expectedRevision = '8';
  await inspecting;
  const ack = await applying;
  assert.equal(ack.pendingReset.phase, 'ARMED');
  const command = peer.commands.at(-1);
  assert.equal(command.expectedRevision, first.revision);
  assert.deepEqual(command.pendingReset, { phase: 'ARM', generation: first.generation });
  assert.deepEqual(command.revokeOrigins, [origin]);
});

for (const [label, phase, corrupt] of [
  ['missing receipt', 'ARM', () => undefined],
  ['unexpected field', 'ARM', receipt => ({ ...receipt, extra: true })],
  ['wrong protocol', 'ARM', receipt => ({ ...receipt, protocol: 'unknown' })],
  ['prior generation', 'ARM', (receipt, command) => ({ ...receipt, generation: command.pendingReset.generation })],
  ['new generation', 'CUTOVER', (receipt, _command, ack) => ({ ...receipt, generation: ack.generation })],
  ['new revision', 'CUTOVER', (receipt, _command, ack) => ({ ...receipt, revision: ack.revision })],
  ['wrong phase', 'CUTOVER', receipt => ({ ...receipt, phase: 'ARMED' })],
]) {
  test(`${phase} with ${label} retires the owner before reporting loss`, async t => {
    const initial = policy(), losses = [];
    const owner = await openBrowserStdioProxy({ binary: process.execPath, targetPolicy: initial,
      onFailure: error => losses.push([error.code, owner.targetAuthority, owner.proxyIdentity]) });
    t.after(() => owner.close());
    let authority = await owner.applyTargetPolicy(revision(initial, '1', [grant]));
    if (phase === 'CUTOVER') authority = await owner.applyTargetPolicy(revision(initial, '2'), reset('ARM', authority));
    peer.reply = (command, ack) => ({ ...ack, pendingReset: corrupt(ack.pendingReset, command, ack) });
    await assert.rejects(owner.applyTargetPolicy(revision(initial, phase === 'ARM' ? '2' : '3'), reset(phase, authority)), unavailable);
    await owner.close();
    assert.deepEqual(losses, [[unavailable.code, undefined, undefined]]);
  });
}

function observation(generation) {
  return { ...grant, intentId: randomUUID(), generation, kind: 'PRIVATE_RESOURCE', navigation: null, resourceType: null,
    port: 443, eligibility: 'APPROVABLE', addressSetFingerprint: targetAddressSetFingerprint(grant.addresses),
    observedAt: Date.now() - 1000, expiresAt: Date.now() + 1000 };
}

test('pending returns current live transport observations and excludes native diagnostics', async t => {
  const owner = await open(policy());
  t.after(() => owner.close());
  const row = observation(owner.targetAuthority.generation);
  peer.reply = (_command, ack) => ({ ...ack, targets: [{ ...row, reason: 'TARGET_APPROVAL_REQUIRED' },
    { ...row, generation: randomUUID() }, { ...row, expiresAt: Date.now() - 1 }] });
  assert.deepEqual(await owner.pendingTargets(), [row]);
});

for (const [label, targets] of [
  ['missing array', () => null], ['over capacity', row => Array(33).fill(row)],
  ['missing identity', row => [{ ...row, intentId: null }]], ['wrong port', row => [{ ...row, port: 80 }]],
  ['wrong address fingerprint', row => [{ ...row, addressSetFingerprint: hash }]],
  ['document purpose', row => [{ ...row, kind: 'DOCUMENT' }]], ['invalid lifetime', row => [{ ...row, expiresAt: row.observedAt }]],
]) {
  test(`pending with ${label} invalidates the endpoint`, async t => {
    const owner = await open(policy());
    t.after(() => owner.close());
    const row = observation(owner.targetAuthority.generation);
    peer.reply = (_command, ack) => ({ ...ack, targets: targets(row) });
    await assert.rejects(owner.pendingTargets(), unavailable);
    assert.equal(owner.targetAuthority, undefined);
  });
}

test('stdio proxy rejects a bootstrap that already grants a target', async () => {
  const targetPolicy = { ...policy(), grants: [grant] };
  await assert.rejects(openBrowserStdioProxy({ binary: process.execPath, targetPolicy }),
    { code: 'BROWSER_EGRESS_TARGET_REJECTED' });
  assert.equal(peer.launch, undefined);
});

test('bootstrap requires an operator executable, DNS policy and revision zero', async () => {
  const initial = policy();
  await assert.rejects(openBrowserStdioProxy({ binary: 'target-proxy', targetPolicy: initial }), { code: 'BROWSER_EGRESS_PROXY_MISSING' });
  await assert.rejects(open({ ...initial, dns: undefined }), denied);
  await assert.rejects(open({ ...initial, binding: { ...initial.binding, revision: '1' } }), denied);
  assert.equal(peer.launch, undefined);
});

test('only a private, acknowledged endpoint returns credentials, and default diagnostics redact them', async t => {
  const initial = policy();
  const owner = await open(initial, partial => {
    assert.equal(partial.targetAuthority, undefined);
    assert.throws(() => partial.proxyCredentials(), closed);
  });
  t.after(() => owner.close());
  const { options, binary, args } = peer.launch;
  assert.deepEqual(args, ['--browser-stdio']);
  assert.deepEqual(options.stdio, ['pipe', 'pipe', 'ignore']);
  assert.equal(options.cwd, dirname(binary));
  assert.equal(options.shell, undefined);
  assert.ok(Object.keys(options.env).every(key => key === 'SystemRoot'));
  const credentials = owner.proxyCredentials();
  assert.equal(credentials.server, 'http://127.0.0.1:4242');
  assert.ok(credentials.password === peer.hello.password);
  for (const value of [credentials, owner]) {
    assert.ok(!inspect(value).includes(credentials.password));
    assert.ok(!JSON.stringify(value).includes(credentials.password));
  }
  assert.equal(owner.capability, undefined);
  const inspected = await owner.inspectTarget(origin);
  assert.equal(inspected.generation, owner.targetAuthority.generation);
  assert.equal(inspected.origin, origin);
  const applied = await owner.applyTargetPolicy(revision(initial, '1', [grant]));
  assert.equal(applied.revision, '1');
  assert.equal(applied.generation, owner.targetAuthority.generation);
  const revoked = await owner.applyTargetPolicy(revision(initial, '2'), { revokeOrigins: [origin] });
  assert.deepEqual(revoked.closedOrigins, [origin]);
  assert.deepEqual(peer.commands.map(({ type, expectedRevision }) => [type, expectedRevision]),
    [['apply', '0'], ['inspect', undefined], ['apply', '0'], ['apply', '1']]);
  assert.equal(new Set(peer.commands.map(command => command.id)).size, 4);
  assert.equal(new Set(peer.commands.filter(c => c.type === 'apply').map(c => c.resolverAddress)).size, 1);
  const closing = owner.close();
  assert.equal(owner.close(), closing);
  await closing;
  assert.equal(peer.exited, true);
  assert.throws(() => owner.proxyCredentials(), closed);
  await assert.rejects(owner.inspectTarget(origin), closed);
});

test('proxy identity retains the acknowledged bootstrap generation and native realm until close', async t => {
  const initial = policy();
  const owner = await open(initial, partial => { assert.equal(partial.proxyIdentity, undefined); });
  t.after(() => owner.close());
  const identity = owner.proxyIdentity;
  assert.deepEqual(identity, { generation: owner.targetAuthority.generation, networkRealmSha256: hash });
  assert.ok(Object.isFrozen(identity));
  const ack = await owner.applyTargetPolicy(revision(initial, '1'));
  assert.notEqual(ack.generation, identity.generation);
  assert.equal(owner.proxyIdentity, identity);
  const closing = owner.close();
  assert.equal(owner.proxyIdentity, undefined);
  await closing;
});

test('every native apply includes the complete union of operator and native protected addresses', async t => {
  const initial = { ...policy(), protectedAddresses: ['192.0.2.47', '127.0.0.1'] };
  const owner = await open(initial);
  t.after(() => owner.close());
  await owner.applyTargetPolicy({ ...initial, binding: { ...initial.binding, revision: '1' } });
  await owner.applyTargetPolicy(revision(initial, '2'));
  for (const command of peer.commands) assert.deepEqual(command.policy.protectedAddresses, ['127.0.0.1', '192.0.2.47', '::1']);
});

test('a protected set over the native policy limit fails before launch without truncation', async () => {
  const protectedAddresses = Array.from({ length: 256 }, (_, index) => '192.0.2.' + index);
  await assert.rejects(open({ ...policy(), protectedAddresses }), denied);
  assert.equal(peer.launch, undefined);
});

test('an unconfirmed live revocation retires both proxy identity and credentials', async () => {
  const initial = policy();
  const owner = await open(initial);
  await owner.applyTargetPolicy(revision(initial, '1', [grant]));
  peer.reply = (_command, ack) => ({ ...ack, closedOrigins: [] });
  await assert.rejects(owner.applyTargetPolicy(revision(initial, '2'), { revokeOrigins: [origin] }), unavailable);
  assert.equal(owner.proxyIdentity, undefined);
  assert.throws(() => owner.proxyCredentials(), closed);
  await owner.close();
  assert.equal(peer.exited, true);
});

test('queued policy changes keep their original owner, DNS, protected addresses, revision and root deadline', async t => {
  const initial = { ...policy(), protectedAddresses: ['192.0.2.47'] };
  const owner = await open(initial);
  t.after(() => owner.close());
  const next = revision(initial, '1', [grant]);
  await assert.rejects(owner.applyTargetPolicy({ ...next, binding: { ...next.binding, principal: 'different' } }), denied);
  await assert.rejects(owner.applyTargetPolicy({ ...next, protectedAddresses: [] }), denied);
  await assert.rejects(owner.applyTargetPolicy({ ...next, dns: {} }), denied);
  await assert.rejects(owner.applyTargetPolicy(next, { pendingReset: {} }), denied);
  await assert.rejects(owner.applyTargetPolicy({ ...next, binding: { ...next.binding, expiresAt: next.binding.expiresAt + 1000 } }),
    { code: 'BROWSER_EGRESS_TARGET_STALE' });
  const [first, second] = await Promise.allSettled([owner.applyTargetPolicy(next), owner.applyTargetPolicy(next)]);
  assert.equal(first.value.revision, '1');
  assert.equal(second.reason.code, 'BROWSER_EGRESS_TARGET_STALE');
  assert.equal(peer.commands.length, 2);
});

test('unexpected startup metadata and incomplete native apply receipts close the partial owner', async () => {
  peer.hello.port = 0;
  let partial;
  await assert.rejects(open(policy(), owner => { partial = owner; }), unavailable);
  assert.equal(peer.exited, true);
  assert.equal(peer.commands.length, 0);
  assert.throws(() => partial.proxyCredentials(), closed);
});
for (const [field, invalid] of Object.entries({ protocol: 'unknown', id: 'unknown', networkRealmSha256: 'f'.repeat(64),
  applied: false, binding: {}, revision: '2', generation: 'bad', authorityFingerprint: 'short', closedOrigins: [origin],
  pendingReset: {}, error: 'detail from private pipe' })) {
  test(`bootstrap rejects an invalid native ${field} acknowledgement and reaps the child`, async () => {
    peer.reply = (_command, ack) => ({ ...ack, [field]: invalid });
    await assert.rejects(open(policy()), unavailable);
    assert.equal(peer.exited, true);
  });
}
for (const [label, reply] of [
  ['different native realm', ack => ({ ...ack, networkRealmSha256: 'b'.repeat(64) })],
  ['wrong origin', ack => ({ ...ack, target: { ...ack.target, origin: 'https://example.org:443' } })],
  ['stale generation', ack => ({ ...ack, target: { ...ack.target, generation: randomUUID() } })],
  ['wrong address fingerprint', ack => ({ ...ack, target: { ...ack.target, addressSetFingerprint: hash } })],
  ['contradictory class', ack => ({ ...ack, target: { ...ack.target, addressClasses: ['HARD_DENY'] } })],
  ['invalid JSON', () => Buffer.from('invalid\n')],
  ['multiple replies', () => Buffer.from('{}\n{}\n')],
  ['overlong reply', () => Buffer.alloc(98_305, 65)],
]) {
  test(`inspection with ${label} invalidates the endpoint`, async () => {
    const owner = await open(policy());
    peer.reply = (_command, ack) => reply(ack);
    await assert.rejects(owner.inspectTarget(origin), unavailable);
    await owner.close();
    assert.throws(() => owner.proxyCredentials(), closed);
    assert.equal(owner.proxyIdentity, undefined);
    assert.equal(peer.exited, true);
  });
}

test('a stalled inspection has four waiting slots and expires with a shortened policy root', async () => {
  const initial = policy();
  const owner = await open(initial);
  const shorter = revision(initial, '1');
  shorter.binding.expiresAt = Date.now() + 160;
  await owner.applyTargetPolicy(shorter);
  peer.reply = () => undefined;
  const waiting = Promise.allSettled(Array.from({ length: 5 }, () => owner.inspectTarget(origin)));
  await assert.rejects(owner.inspectTarget(origin), { code: 'BROWSER_EGRESS_TARGET_LIMIT' });
  assert.ok((await waiting).every(entry => entry.status === 'rejected' && entry.reason.code === unavailable.code));
  assert.equal(owner.proxyIdentity, undefined);
  await owner.close();
  assert.equal(peer.commands.filter(command => command.type === 'inspect').length, 1);
  assert.equal(peer.exited, true);
});

test('registration can cancel startup before any native process or endpoint exists', async () => {
  await assert.rejects(open(policy(), owner => { void owner.close(); }), closed);
  assert.equal(peer.launch, undefined);
});

test('unexpected native exit immediately retires credentials', async () => {
  const owner = await open(policy());
  peer.exit();
  assert.equal(owner.targetAuthority, undefined);
  assert.equal(owner.proxyIdentity, undefined);
  await assert.rejects(owner.applyTargetPolicy(revision(policy(), '1')), closed);
  await owner.close();
});

test('loss of a control pipe retires proxy identity even before the process exits', async t => {
  const owner = await open(policy());
  t.after(() => owner.close());
  await peer.losePipe();
  assert.equal(owner.proxyIdentity, undefined);
  assert.throws(() => owner.proxyCredentials(), closed);
});

test('startup without a native hello expires before its longer root deadline', { timeout: 10_000 }, async () => {
  const initial = policy();
  peer.hello = null;
  await assert.rejects(open(initial), unavailable);
  assert.ok(Date.now() < initial.binding.expiresAt);
  assert.equal(peer.exited, true);
});

test('close escalates a stuck EOF and rejects an unconfirmed process exit', async () => {
  const owner = await open(policy());
  peer.ignoreEof = true;
  peer.unreapable = true;
  await assert.rejects(owner.close(), { code: 'BROWSER_EGRESS_CLEANUP_FAILED' });
  assert.deepEqual(peer.kills, ['SIGKILL']);
  assert.throws(() => owner.proxyCredentials(), closed);
});
