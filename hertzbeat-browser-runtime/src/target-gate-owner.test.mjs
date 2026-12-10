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
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { TargetGateOwner, encodeTargetGateOwner } from './target-gate-owner.mjs';
import { verifyTargetGatePackage } from './target-gate-artifact.mjs';

async function fixture(changes = {}) {
  const artifact = await verifyTargetGatePackage();
  const source = await readFile(new URL('../target-gate/source/gate.js', import.meta.url), 'utf8');
  const manifest = JSON.parse(await readFile(new URL('../target-gate/source/manifest.json', import.meta.url), 'utf8'));
  const url = `chrome-extension://${artifact.extensionId}/gate.js`, workerId = 'fixed-worker';
  let rules = [], browserClosed = 0, nativeClosed = 0, failure = 0, detached = 0;
  const chrome = { runtime: { id: artifact.extensionId, getManifest: () => structuredClone(changes.manifest ?? manifest) },
    declarativeNetRequest: { getSessionRules: async () => structuredClone(rules), updateSessionRules: async value => {
      rules = rules.filter(rule => !value.removeRuleIds.includes(rule.id)).concat(structuredClone(value.addRules));
    } } };
  const sandbox = { chrome, URL, console, setTimeout, clearTimeout }; sandbox.globalThis = sandbox;
  runInNewContext(source, sandbox);
  const binding = { principal: 'operator', workspace: '', rootFlowId: 'flow', targetId: 'target', collectorZone: 'zone',
    browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 60_000 };
  const owner = { targetGate: artifact, capability: { status: 'VERIFIED', generation: randomUUID(), networkPolicyFingerprint: 'a'.repeat(64) },
    targetAuthority: { revision: '0', generation: randomUUID() }, close: async () => { nativeClosed++; owner.capability.status = 'UNVERIFIED'; } };
  const root = new EventEmitter();
  const main = { targetId: 'main', type: 'page' };
  const targets = [main, { targetId: workerId, type: 'service_worker', url }, ...(changes.extraTargets ?? [])];
  const retired = [];
  root.detach = async () => { detached++; };
  root.send = async (method, params = {}) => {
    if (method === 'Target.getBrowserContexts') return { browserContextIds: [] };
    if (method === 'Target.getTargets') return { targetInfos: structuredClone(targets) };
    if (method === 'Target.getTargetInfo') return { targetInfo: structuredClone(targets.find(value => value.targetId === params.targetId) ?? main) };
    if (method === 'Target.closeTarget') {
      retired.push(params.targetId);
      if (changes.refuseRetirement) return { success: false };
      return { success: true };
    }
    if (method === 'Target.attachToTarget') return { sessionId: 'private-worker-session' };
    if (method === 'Target.sendMessageToTarget') {
      const command = JSON.parse(params.message);
      if (command.method === 'Debugger.enable') (changes.lateScript ? value => setTimeout(value, 10) : queueMicrotask)(() => root.emit('Target.receivedMessageFromTarget', {
        sessionId: params.sessionId, message: JSON.stringify({ method: 'Debugger.scriptParsed', params: { scriptId: 'fixed-script', url } }),
      }));
      if (command.method === 'Debugger.enable' && changes.inspectorDuringInitialize) queueMicrotask(() => root.emit('Target.receivedMessageFromTarget', {
        sessionId: params.sessionId, message: JSON.stringify({ method: changes.inspectorDuringInitialize,
          params: changes.inspectorDuringInitialize === 'Inspector.detached' ? { reason: 'target_closed' } : {} }),
      }));
      let result;
      if (command.method === 'Debugger.getScriptSource') result = { scriptSource: changes.script ?? source };
      else if (command.method === 'Runtime.evaluate') {
        try { result = { result: { value: await runInNewContext(command.params.expression, sandbox) } }; }
        catch { result = { exceptionDetails: {} }; }
        if (command.params.expression.startsWith('globalThis.__hertzbeatTargetGate.initialize')) {
          if (changes.readyDrift === 'counter') owner.targetAuthority.revision = '1';
          if (changes.readyDrift === 'native-generation') owner.targetAuthority.generation = randomUUID();
          if (changes.readyDrift === 'owner-generation') owner.capability.generation = randomUUID();
          if (changes.readyDrift === 'realm') owner.capability.networkPolicyFingerprint = 'b'.repeat(64);
        }
        if (changes.clearDuringInitialize && command.params.expression.startsWith('globalThis.__hertzbeatTargetGate.initialize'))
          root.emit('Target.receivedMessageFromTarget', { sessionId: params.sessionId, message: JSON.stringify({ method: 'Runtime.executionContextsCleared', params: {} }) });
      } else result = {};
      queueMicrotask(() => root.emit('Target.receivedMessageFromTarget', { sessionId: params.sessionId, message: JSON.stringify({ id: command.id, result }) }));
    }
    return {};
  };
  const browser = { isConnected: () => !browserClosed, newBrowserCDPSession: async () => root,
    close: async () => { browserClosed++; } };
  const page = { url: () => 'about:blank', frames: () => [{}] }, context = new EventEmitter();
  context.browser = () => browser; context.pages = () => [page];
  context.newCDPSession = async () => ({ send: async () => ({ targetInfo: { targetId: 'main', type: 'page' } }), detach: async () => {} });
  const gate = new TargetGateOwner({ browser, context, owner, binding, onFailure: () => { failure++; } });
  return { gate, root, owner, binding, browser, context, rules: () => rules, mutateRules: value => { rules = value; },
    sandbox, workerId, url, retired, counts: () => ({ browserClosed, nativeClosed, failure, detached }) };
}

test('owner encoding preserves raw256-unit identities through distinct typed digests', () => {
  const binding = { principal: '\u{1f642}'.repeat(128), workspace: '', rootFlowId: 'flow', targetId: 'target', collectorZone: 'zone',
    browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 60_000 };
  const encoded = encodeTargetGateOwner(binding);
  assert.match(encoded.principal, /^p1:[a-f0-9]{64}$/); assert.match(encoded.workspace, /^w1:[a-f0-9]{64}$/);
  assert.equal(binding.principal.length, 256); assert.equal(binding.workspace, '');
  assert.notEqual(encoded.workspace, encodeTargetGateOwner({ ...binding, workspace: ' ' }).workspace);
  assert.notEqual(encoded.principal, encodeTargetGateOwner({ ...binding, principal: encoded.principal }).principal);
  assert.throws(() => encodeTargetGateOwner({ ...binding, principal: 'a'.repeat(257) }));
});

test('verified fixed worker starts deny-only and ACKs exact raw owner and physical counter', async () => {
  const f = await fixture();
  try {
    await f.gate.initialize(); await f.gate.initialize(); assert.equal(f.gate.available, true);
    assert.equal(f.gate.matchesTarget({ targetId: f.workerId, type: 'service_worker', url: f.url }), true);
    assert.equal(f.gate.matchesTarget({ targetId: f.workerId, type: 'service_worker', url: 'https://page.example/worker.js' }), false);
    assert.equal(f.rules().length, 1); assert.equal(f.rules()[0].action.type, 'block');
    const binding = { ...f.binding, revision: '1' }, grants = [{ origin: 'https://example.test:443', addresses: ['1.1.1.1'], private: false }];
    const receipt = await f.gate.applyTargetPolicy({ protocol: 'managed-target-v1', binding, grants });
    assert.deepEqual(receipt, { protocol: 'dnr-target-v1', applied: true, binding, ownerGeneration: f.owner.capability.generation, revision: '1' });
    assert.equal(f.rules().length, 2); assert.match(f.rules()[1].condition.regexFilter, /^\^wss:/);
    f.owner.targetAuthority = { revision: '1', generation: randomUUID() };
  } finally { await f.gate.close(); }
  assert.equal(f.rules().length, 1); assert.equal(f.gate.available, false);
});

for (const mode of ['script', 'permission']) test(`loaded ${mode} mismatch cannot create capability or allow rules`, async () => {
  const changes = mode === 'script' ? { script: 'untrusted' } : { manifest: { manifest_version: 3, permissions: ['declarativeNetRequest', 'tabs'] } };
  const f = await fixture(changes);
  await assert.rejects(f.gate.initialize()); assert.equal(f.gate.available, false);
  assert.equal(f.rules().some(rule => rule.action.type === 'allow'), false);
  assert.equal(f.counts().nativeClosed > 0, true); assert.equal(f.counts().browserClosed > 0, true);
});

test('wrong owner and stale physical revision fail before rule update', async () => {
  for (const changes of [{ workspace: 'foreign', revision: '1' }, { revision: '2' }]) {
    const f = await fixture(); await f.gate.initialize();
    await assert.rejects(f.gate.applyTargetPolicy({ protocol: 'managed-target-v1', binding: { ...f.binding, ...changes }, grants: [] }));
    assert.equal(f.rules().some(rule => rule.action.type === 'allow'), false); await f.gate.close().catch(() => {});
  }
});

test('worker loss immediately invalidates capability and terminates both owner transports', async () => {
  const f = await fixture(); await f.gate.initialize();
  f.root.emit('Target.targetDestroyed', { targetId: f.workerId });
  assert.equal(f.gate.available, false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.counts().nativeClosed > 0, true); assert.equal(f.counts().browserClosed > 0, true);
  await f.gate.close().catch(() => {});
});

for (const method of ['Inspector.targetCrashed', 'Inspector.detached']) {
  const nested = (f, sessionId) => f.root.emit('Target.receivedMessageFromTarget', {
    sessionId, message: JSON.stringify({ method, params: method === 'Inspector.detached' ? { reason: 'target_closed' } : {} }),
  });
  test(`owned ${method} invalidates immediately and terminates exactly once`, async () => {
    const f = await fixture(); await f.gate.initialize();
    try {
      nested(f, 'private-worker-session');
      assert.equal(f.gate.available, false);
      nested(f, 'private-worker-session');
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(f.counts(), { browserClosed: 1, nativeClosed: 1, failure: 1, detached: 0 });
      await f.gate.close(); await f.gate.close();
      nested(f, 'private-worker-session');
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(f.counts(), { browserClosed: 1, nativeClosed: 1, failure: 1, detached: 1 });
    } finally { await f.gate.close(); }
  });
  test(`foreign SID ${method} cannot retire this owner`, async () => {
    const f = await fixture(); await f.gate.initialize();
    try {
      nested(f, 'foreign-worker-session');
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(f.gate.available, true);
      assert.deepEqual(f.counts(), { browserClosed: 0, nativeClosed: 0, failure: 0, detached: 0 });
    } finally { await f.gate.close(); }
  });
  test(`owned ${method} during initialization cannot publish a capability`, async () => {
    const f = await fixture({ inspectorDuringInitialize: method });
    try {
      await assert.rejects(f.gate.initialize(), { code: 'BROWSER_TARGET_GATE_UNVERIFIED' });
      assert.equal(f.gate.available, false);
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(f.counts(), { browserClosed: 1, nativeClosed: 1, failure: 1, detached: 0 });
    } finally { await f.gate.close(); }
  });
}

test('late native script metadata is awaited within the bounded source handshake', async () => {
  const f = await fixture({ lateScript: true });
  try { await f.gate.initialize(); assert.equal(f.gate.available, true); } finally { await f.gate.close(); }
});

test('worker state loss during the initial readback never creates a verified capability', async () => {
  const f = await fixture({ clearDuringInitialize: true });
  await assert.rejects(f.gate.initialize()); assert.equal(f.gate.available, false); await f.gate.close();
});

test('unconfirmed rule readback cannot ACK a policy', async () => {
  const f = await fixture(); await f.gate.initialize();
  f.sandbox.chrome.declarativeNetRequest.getSessionRules = async () => [{ id: 999, priority: 99, action: { type: 'allow' }, condition: {} }];
  await assert.rejects(f.gate.applyTargetPolicy({ protocol: 'managed-target-v1', binding: { ...f.binding, revision: '1' }, grants: [] }));
  assert.equal(f.gate.available, false); await f.gate.close();
});

test('hanging DNR close falls back to confirmed physical cleanup within the owner budget', async () => {
  const f = await fixture(); await f.gate.initialize(); const send = f.root.send.bind(f.root);
  f.root.send = (method, params) => {
    if (method === 'Target.sendMessageToTarget' && JSON.parse(params.message).params?.expression?.includes('__hertzbeatTargetGate.close')) return new Promise(() => {});
    return send(method, params);
  };
  const started = Date.now(); await f.gate.close(); await f.gate.close();
  assert(Date.now() - started < 900); assert.equal(f.counts().browserClosed, 1); assert.equal(f.counts().nativeClosed, 1);
});

test('normal physical cleanup beyond100ms is confirmed while a hung owner remains PARTIAL', async () => {
  for (const hangs of [false, true]) {
    const f = await fixture(); await f.gate.initialize();
    f.root.send = async () => { throw new Error('disconnected'); };
    f.owner.close = () => hangs ? new Promise(() => {}) : new Promise(resolve => setTimeout(resolve, 200));
    const started = Date.now();
    if (hangs) await assert.rejects(f.gate.close(), error => error.code === 'DOMAIN_CLEANUP_PARTIAL');
    else await f.gate.close();
    assert(Date.now() - started < 1700); assert.equal(f.gate.available, false);
  }
});

test('late root after cancellation cannot bind a worker or strand a private session', async () => {
  const f = await fixture(); let release, reached;
  const pending = new Promise(resolve => { release = resolve; }), created = new Promise(resolve => { reached = resolve; });
  f.browser.newBrowserCDPSession = () => { reached(); return pending; };
  const initialized = f.gate.initialize(), rejected = assert.rejects(initialized);
  await created; await f.gate.close(); release(f.root); await rejected; await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.gate.available, false); assert.equal(f.counts().detached, 1); assert.equal(f.rules().length, 0);
});

test('a hung identification detach cannot strand startup before its owner deadline', async () => {
  const f = await fixture();
  f.context.newCDPSession = async () => ({ send: async () => ({ targetInfo: { targetId: 'main', type: 'page' } }),
    detach: () => new Promise(() => {}) });
  try {
    const initialized = f.gate.initialize().then(() => 'READY', () => 'REJECTED');
    const result = await Promise.race([initialized, new Promise(resolve => setTimeout(() => resolve('HUNG'), 250))]);
    assert.equal(result, 'REJECTED'); assert.equal(f.gate.available, false);
  } finally { await f.gate.close(); }
});

for (const mode of ['same-context-page', 'foreign-context-page', 'visible-page', 'worker', 'unknown-surface']) {
  test(`deny-only startup rejects every extra native surface: ${mode}`, async () => {
    const type = mode === 'worker' ? 'worker' : mode === 'unknown-surface' ? 'other' : 'page';
    const f = await fixture({ extraTargets: [{ targetId: 'extra-view', type,
      ...(mode === 'foreign-context-page' ? { browserContextId: 'foreign' } : {}) }] });
    if (mode === 'visible-page') { const page = f.context.pages()[0]; f.context.pages = () => [page, {}]; }
    await assert.rejects(f.gate.initialize()); assert.equal(f.gate.available, false);
    assert.deepEqual(f.retired, []); assert.equal(f.rules().some(rule => rule.action.type === 'allow'), false);
    await f.gate.close();
  });
}

for (const readyDrift of ['counter', 'native-generation', 'owner-generation', 'realm']) {
  test(`deny-only readback cannot publish capability after authority changes: ${readyDrift}`, async () => {
    const f = await fixture({ readyDrift });
    await assert.rejects(f.gate.initialize()); assert.equal(f.gate.available, false);
    assert.deepEqual(f.retired, []); assert.equal(f.rules().some(rule => rule.action.type === 'allow'), false);
    await f.gate.close();
  });
}
