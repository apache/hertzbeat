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
import { createHash, randomUUID } from 'node:crypto';
import { openOwnedBrowser } from './owned-browser.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { documentOrigin } from './origin-policy.mjs';

const isolatedNeko = process.platform === 'linux' && process.env.HERTZBEAT_BROWSER_EGRESS_MODE === 'namespace'
  && process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT === 'neko' && Boolean(process.env.HERTZBEAT_BROWSER_NEKO_BINARY);

const fixtureUrl = process.env.HERTZBEAT_INSPECTION_FIXTURE_URL;
const isolatedPage = process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT === 'screenshot' && fixtureUrl
  && (process.env.HERTZBEAT_BROWSER_EGRESS_MODE === 'chromium-proxy'
    || process.platform === 'linux' && process.env.HERTZBEAT_BROWSER_EGRESS_MODE === 'namespace');

test('native Direct page recording uses its verified owner for approval, leased input and semantic checkpoints',
  { skip: !isolatedPage, timeout: 45_000 }, async () => {
    const origin = documentOrigin(fixtureUrl), deadline = Date.now() + 40_000;
    const binding = { contextId: randomUUID(), leaseId: randomUUID(), deadline };
    const target = { principal: 'owned-browser-regression', workspace: '', targetId: 'direct-recording',
      rootFlowId: 'direct-recording:v1:' + createHash('sha256').update(origin).digest('hex'), collectorZone: 'isolated-proof',
      browserSessionId: binding.contextId, revision: '0', expiresAt: deadline };
    const bootstrap = { binding, seq: 1, nonce: randomUUID(), epoch: { bindingId: randomUUID(), permanent: '0', session: '0' },
      intentId: null, intentDecision: null, targetPolicy: { protocol: 'managed-target-v1', binding: target, grants: [] },
      rootAdmission: { origin, source: 'EXPLICIT_USER_START' }, executionMode: 'INTERACTIVE', allowlist: [origin], documentGrants: [], denials: [] };
    const flow = { url: fixtureUrl, manualOnly: true, state: {} };
    const workspace = new FlowWorkspace(flow);
    try {
      const owned = await openOwnedBrowser({ url: fixtureUrl, deadline, domainBootstrap: bootstrap,
        register: value => Object.assign(flow, value), onFailure: () => { flow.state.scopeFailure = 'DOMAIN_UNVERIFIED'; } });
      assert.equal(owned.domainReply.status, 'APPLIED');
      assert.deepEqual(owned.domainReply.binding, binding);
      assert.equal(owned.domainReply.capability.generation, flow.egress.capability.generation);
      assert.equal(owned.domainReply.capability.status, 'VERIFIED');
      assert.equal(flow.desktop, undefined);
      const approval = await workspace.domainCommand({ type: 'domainPending', binding });
      assert.deepEqual(approval.binding, binding);
      await flow.page.goto(fixtureUrl, { waitUntil: 'domcontentloaded', timeout: 8000 });
      await flow.page.setContent('<input type="password" value="fixture"><button onclick="this.textContent=\'Saved\'">Save</button>');
      flow.ready = true;
      await workspace.command({ action: 'take' });
      await workspace.command({ action: 'record' });
      const live = await workspace.command({ action: 'view' });
      assert.deepEqual(Object.keys(live).sort(), ['frame', 'inputSequence', 'selection']);
      assert.equal(live.inputSequence, 0);
      const box = await flow.page.getByRole('button', { name: 'Save' }).boundingBox();
      for (const [index, type] of ['pointerDown', 'pointerUp'].entries()) {
        await workspace.command({ action: 'interact', id: randomUUID(), frameId: live.frame.id,
          interaction: { type, sequence: index + 1, leaseId: live.frame.leaseId, x: box.x + box.width / 2, y: box.y + box.height / 2 } });
      }
      assert.equal(await flow.page.getByRole('button').textContent(), 'Saved');
      assert.equal((await workspace.command({ action: 'view' })).inputSequence, 2);
      const checkpoint = await workspace.command({ action: 'frame' });
      assert.deepEqual(Object.keys(checkpoint.frame).sort(), ['buttons', 'height', 'id', 'image', 'inputs', 'width']);
      const stopped = await workspace.command({ action: 'stop' });
      assert.deepEqual(stopped.steps.map(step => step.type), ['tap']);
      await assert.rejects(workspace.workspaceState({ readyText: 'Saved' }), /SESSION_SNAPSHOT_REJECTED/);
      await assert.rejects(workspace.renewConnection(), /WORKSPACE_KEEPALIVE_REJECTED/);
    } finally {
      try { await workspace.close(); } finally { await flow.browser?.close(); }
    }
  });

test('real owned DEFAULT browser exports restored state after its first unattended observation',
  { skip: !isolatedNeko, timeout: 40_000 }, async t => {
    assert(process.env.HERTZBEAT_BROWSER_EGRESS_CONFIG, 'A private operator DNS/realm config is required');
    const keepAlive = setInterval(() => {}, 1000);
    t.after(() => clearInterval(keepAlive));
    const origin = 'http://echo.websocket.org', deadline = Date.now() + 30_000, session = randomUUID();
    const state = { cookies: [{ name: 'hb_owned_synthetic', value: 'known-synthetic-cookie', domain: 'echo.websocket.org',
      path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [{ origin,
      localStorage: [{ name: 'hb_owned_synthetic', value: 'known-synthetic-local' }], indexedDB: [{
        name: 'hb-owned-regression', version: 1, stores: [{ name: 'records', records: [{ value: { id: 1, label: 'known-synthetic-row' } }],
          indexes: [{ name: 'label', keyPath: 'label', multiEntry: false, unique: true }], autoIncrement: false, keyPath: 'id' }],
      }] }] };
    const targetBinding = { principal: 'owned-browser-regression', workspace: '', rootFlowId: randomUUID(), targetId: 'synthetic-root',
      collectorZone: 'isolated-proof', browserSessionId: session, revision: '0', expiresAt: deadline };
    const bootstrap = { binding: { contextId: session, leaseId: randomUUID(), deadline }, seq: 1, nonce: randomUUID(),
      epoch: { bindingId: randomUUID(), permanent: '0', session: '0' }, intentId: null, intentDecision: null,
      targetPolicy: { protocol: 'managed-target-v1', binding: targetBinding, grants: [] },
      rootAdmission: { origin: origin + ':80', source: 'EXPLICIT_USER_START' }, executionMode: 'UNATTENDED',
      allowlist: [origin + ':80'], documentGrants: [], denials: [] };
    const owned = {}; let cancelled = false, failure;
    try {
      const ready = await openOwnedBrowser({ environment: process.env, url: origin + '/owned-regression', deadline,
        domainBootstrap: bootstrap, storageState: state, register: value => Object.assign(owned, value), cancelled: () => cancelled,
        onFailure: error => { failure = error?.code ?? 'DOMAIN_UNVERIFIED'; } });
      Object.assign(owned, ready);
      assert.equal(ready.domainReply.capability.status, 'VERIFIED');
      assert.equal(owned.context.pages().length, 1); assert.equal(owned.page.url(), 'about:blank');
      t.diagnostic('restore and private bootstrap verified');
      // Observe directly: a UI pending poll must not be required to make unattended startup usable.
      await owned.originPolicy.waitForApproval();
      assert.equal(owned.egress.targetAuthority.revision, '1');
      t.diagnostic('first unattended observation passed');
      assert.deepEqual(await owned.context.storageState({ indexedDB: true }), state);
      t.diagnostic('SDK storage export matched restored synthetic state');
      assert.equal(failure, undefined);
    } finally {
      cancelled = true;
      const policyClose = await Promise.allSettled([owned.originPolicy?.close()]);
      const actions = [() => owned.targetGate?.close(), () => owned.nativePolicy?.close(),
        () => owned.browser ? owned.browser.close() : owned.context?.close(), () => owned.egress?.close(),
        () => owned.policyStore?.close(), () => owned.desktop?.close()];
      const outcomes = policyClose.concat(await Promise.allSettled(actions.map(action => Promise.resolve().then(action))));
      assert(outcomes.every(value => value.status === 'fulfilled'), 'Every registered owner must confirm cleanup');
      if (owned.browser) assert.equal(owned.browser.isConnected(), false);
    }
  });
