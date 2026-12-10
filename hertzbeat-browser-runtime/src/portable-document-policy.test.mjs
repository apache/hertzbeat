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
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { PortableDocumentPolicy } from './portable-document-policy.mjs';
import { targetGateArtifact } from './target-gate-artifact.mjs';

function fixture() {
  const url = `chrome-extension://${targetGateArtifact.extensionId}/${targetGateArtifact.script}`;
  const target = { type: 'service_worker', targetId: 'verified-target', url };
  const worker = new EventEmitter(), page = new EventEmitter(), context = new EventEmitter();
  let connected = true, rules = [];
  const dnr = {
    getDynamicRules: async () => structuredClone(rules),
    updateDynamicRules: async ({ removeRuleIds, addRules }) => {
      rules = [...rules.filter(rule => !removeRuleIds.includes(rule.id)), ...structuredClone(addRules)];
    },
  };
  worker.url = () => url;
  worker.evaluate = async (fn, input) => structuredClone(await runInNewContext('(' + fn + ')(input)', {
    chrome: { declarativeNetRequest: dnr }, input,
  }));
  const browser = { isConnected: () => connected, close: async () => { connected = false; } };
  context.browser = () => browser; context.pages = () => [page]; context.serviceWorkers = () => [worker];
  page.context = () => context; page.url = () => 'about:blank'; page.isClosed = () => false; page.opener = async () => null;
  page.frames = () => [{}];
  context.newCDPSession = async () => {
    const cdp = new EventEmitter();
    cdp.detach = async () => {};
    cdp.send = async method => {
      if (method === 'Target.getTargets') return { targetInfos: [target] };
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
      return {};
    };
    return cdp;
  };
  const targetGate = { available: true, initialize: async () => {}, matchesTarget: info => info?.targetId === target.targetId };
  const policy = new PortableDocumentPolicy({ browser, context, targetGate });
  return { policy, page, context, browser, dnr, worker, targetGate, rules: () => rules };
}

test('document revisions acknowledge exact origins and leave deny-only on close', async () => {
  const f = fixture();
  assert.deepEqual(await f.policy.initialize(), { revision: '0' });
  assert.deepEqual(f.rules().map(rule => rule.action.type), ['block']);
  assert.deepEqual(await f.policy.apply(['https://Portal.Example.:443']), { revision: '1' });
  const allow = f.rules().find(rule => rule.action.type === 'allow');
  assert.deepEqual(allow.condition.resourceTypes, ['main_frame', 'sub_frame']);
  const pattern = new RegExp(allow.condition.regexFilter, 'i');
  assert.ok(pattern.test('https://portal.example./page'));
  assert.ok(pattern.test('https://portal.example:443/page'));
  assert.equal(pattern.test('https://sub.portal.example/page'), false);
  assert.equal(pattern.test('https://portal.example:444/page'), false);
  assert.deepEqual(await f.policy.ready(f.page), { revision: '1' });
  await f.policy.close();
  assert.deepEqual(f.rules().map(rule => rule.action.type), ['block']);
  assert.equal(f.policy.available, false);
});

test('queued applies snapshot their input and ready observes its place in the queue', async () => {
  const f = fixture(); await f.policy.initialize();
  const origins = ['http://[::1]:8080'];
  const first = f.policy.apply(origins), ready = f.policy.ready(f.page);
  origins[0] = 'file:///invalid';
  const next = f.policy.apply([]);
  assert.deepEqual(await Promise.all([first, ready, next]), [{ revision: '1' }, { revision: '1' }, { revision: '2' }]);
  assert.deepEqual(f.rules().map(rule => rule.action.type), ['block']);
  await f.policy.close();
});

test('a read-only readiness check keeps the acknowledged revision available until the next write', async () => {
  const f = fixture();
  await f.policy.initialize();
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const read = f.dnr.getDynamicRules;
  f.dnr.getDynamicRules = async () => { started.resolve(); await finish.promise; return read(); };
  const ready = f.policy.ready(f.page);
  await started.promise;
  assert.equal(f.policy.available, true);
  const write = f.policy.apply([]);
  assert.equal(f.policy.available, false);
  finish.resolve();
  assert.deepEqual(await ready, { revision: '0' });
  assert.deepEqual(await write, { revision: '1' });
  assert.equal(f.policy.available, true);
  await f.policy.close();
});

test('enforces the managed target session limit of 64 distinct document origins', async () => {
  const f = fixture();
  await f.policy.initialize();
  const origins = Array.from({ length: 64 }, (_, i) => 'https://portal-' + i + '.example');
  assert.deepEqual(await f.policy.apply(origins), { revision: '1' });
  assert.equal(f.rules().length, 65);
  await assert.rejects(f.policy.apply([...origins, 'https://extra.example']), { code: 'DOMAIN_UNVERIFIED' });
  assert.equal(f.browser.isConnected(), false);

  const duplicate = fixture();
  await duplicate.policy.initialize();
  await assert.rejects(duplicate.policy.apply(['https://portal.example', 'https://PORTAL.example.:443']), { code: 'DOMAIN_UNVERIFIED' });
  assert.equal(duplicate.browser.isConnected(), false);
});

test('a foreign dynamic rule or a different worker prevents initialization', async () => {
  for (const foreign of [true, false]) {
    const f = fixture();
    if (foreign) f.rules().push({ id: 7 }); else f.targetGate.matchesTarget = () => false;
    await assert.rejects(f.policy.initialize(), { code: 'DOMAIN_UNVERIFIED' });
    assert.equal(f.browser.isConnected(), false);
    assert.deepEqual(f.rules(), foreign ? [{ id: 7 }] : []);
  }
});

test('a bad grant or changed readback retires the browser and cancels queued authority', async () => {
  for (const invalid of [true, false]) {
    const f = fixture(); await f.policy.initialize();
    let failures = 0; f.policy.observe(() => {}, () => { failures++; });
    if (!invalid) {
      const update = f.dnr.updateDynamicRules;
      f.dnr.updateDynamicRules = async change => {
        await update(change); f.rules()[1].condition.resourceTypes.push('image');
      };
    }
    const apply = f.policy.apply([invalid ? 'https://example.test/path' : 'http://[::1]:8081']);
    const later = f.policy.apply([]);
    await Promise.all([apply, later].map(work => assert.rejects(work, { code: 'DOMAIN_UNVERIFIED' })));
    assert.equal(f.browser.isConnected(), false); assert.equal(failures, 1);
    await f.policy.close();
  }
});

test('close fences an in-flight grant and reports unconfirmed physical teardown', async () => {
  const f = fixture(); await f.policy.initialize();
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  f.dnr.updateDynamicRules = async () => { started.resolve(); await finish.promise; };
  const pending = f.policy.apply(['https://portal.example']); await started.promise;
  const closing = f.policy.close(); assert.equal(f.policy.close(), closing); await closing;
  assert.equal(f.browser.isConnected(), false);
  finish.resolve(); await assert.rejects(pending, { code: 'DOMAIN_UNVERIFIED' });

  const broken = fixture(); await broken.policy.initialize();
  broken.browser.close = async () => {};
  broken.dnr.getDynamicRules = async () => { throw new Error(); };
  await assert.rejects(broken.policy.close(), { code: 'DOMAIN_CLEANUP_PARTIAL' });
});

test('loss of the verified worker invalidates the last revision immediately', async () => {
  const f = fixture(); await f.policy.initialize();
  f.worker.emit('close');
  assert.equal(f.policy.available, false);
  await f.policy.close(); assert.equal(f.browser.isConnected(), false);
  await assert.rejects(f.policy.ready(f.page), { code: 'DOMAIN_UNVERIFIED' });
});

test('boot and ready reject a page replaced or closed during readback', async () => {
  const boot = fixture(), original = boot.dnr.updateDynamicRules;
  boot.dnr.updateDynamicRules = async change => {
    await original(change);
    boot.context.pages = () => [Object.create(boot.page)];
  };
  await assert.rejects(boot.policy.initialize(), { code: 'DOMAIN_UNVERIFIED' });
  assert.equal(boot.browser.isConnected(), false);

  const active = fixture(); await active.policy.initialize();
  active.dnr.getDynamicRules = async () => {
    active.page.isClosed = () => true;
    return structuredClone(active.rules());
  };
  await assert.rejects(active.policy.ready(active.page), { code: 'DOMAIN_UNVERIFIED' });
  assert.equal(active.browser.isConnected(), false);
});

test('initialization keeps the launcher page through target-gate verification', async () => {
  const f = fixture(), replacement = Object.create(f.page);
  f.targetGate.initialize = async () => { f.context.pages = () => [replacement]; };
  await assert.rejects(f.policy.initialize(), { code: 'DOMAIN_UNVERIFIED' });
  assert.equal(f.browser.isConnected(), false);
});
