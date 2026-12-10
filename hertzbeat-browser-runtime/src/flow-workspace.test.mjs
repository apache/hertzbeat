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
import { FlowWorkspace } from './flow-workspace.mjs';

function controlledWorkspace(flow, steps = [], full = () => false) {
  return new FlowWorkspace(flow, { recorder: {
    start: async () => {}, stop: async () => ({ steps: structuredClone(steps) }), cancel: async () => {},
    get atLimit() { return full(); }
  } });
}

test('control changes are rejected during execution; manual steps are bounded and copied', async () => {
  let finish;
  const flow = { page: { isClosed: () => false, frames: () => [], getByRole: () => ({ click: async () => {} }) }, ready: true };
  const workspace = controlledWorkspace(flow, [{ type: 'tap', target: 'Increment' }]);
  const running = workspace.execute(() => new Promise(resolve => { finish = resolve; }));
  await assert.rejects(workspace.command({ action: 'take' }), /WORKSPACE_BUSY/);
  finish(); await running;
  await workspace.command({ action: 'take' });
  await assert.rejects(workspace.execute(async () => {}), /WORKSPACE_HUMAN_CONTROL/);
  await assert.rejects(workspace.command({ action: 'text', text: 'secret' }), /INVALID_WORKSPACE_COMMAND/);
  await workspace.command({ action: 'record' });
  await workspace.command({ action: 'tap', target: 'Increment' });
  const result = await workspace.command({ action: 'stop' });
  assert.deepEqual(result.steps, [{ type: 'tap', target: 'Increment' }]);
  result.steps[0].target = 'changed';
  assert.deepEqual((await workspace.command({ action: 'stop' })).steps, [{ type: 'tap', target: 'Increment' }]);
  await workspace.command({ action: 'release' });
  await workspace.execute(async () => {});
});

test('credential-backed pages allow takeover but reject recording; failed actions are not recorded', async () => {
  await assert.rejects(new FlowWorkspace({}).command({action:'take'}), /WORKSPACE_UNAVAILABLE/);
  for (const flow of [{page:{isClosed:()=>false},ready:true,sensitive:true}, {page:{isClosed:()=>false},ready:true,session:{}}]) {
    const view = new FlowWorkspace(flow);
    await view.command({action:'take'});
    await assert.rejects(view.command({action:'record'}), /WORKSPACE_SENSITIVE/);
  }
  const workspace = controlledWorkspace({ page: { isClosed: () => false, frames: () => [], getByRole: () => ({ click: async () => { throw new Error('private page text'); } }) }, ready: true });
  await workspace.command({ action: 'take' });
  await workspace.command({ action: 'record' });
  await assert.rejects(workspace.command({ action: 'tap', target: 'Increment' }), /^Error: WORKSPACE_ACTION_UNCONFIRMED$/);
  assert.deepEqual(await workspace.command({ action: 'stop' }), { steps: [], error: 'WORKSPACE_ACTION_UNCONFIRMED' });
  await assert.rejects(workspace.command({ action: 'tap', target: 'Increment' }), /WORKSPACE_ACTION_UNCONFIRMED/);
  await assert.rejects(workspace.command({ action: 'record' }), /WORKSPACE_ACTION_UNCONFIRMED/);
  await workspace.command({ action: 'release' });
  await assert.rejects(workspace.execute(async () => {}), /WORKSPACE_ACTION_UNCONFIRMED/);
});

test('pending manual action blocks release and recording changes; overflow is rejected before clicking', async () => {
  let finish;
  let clicks = 0;
  const flow = { ready: true, page: { isClosed: () => false, frames: () => [], getByRole: () => ({ click: async () => {
    clicks++;
    if (clicks === 1) await new Promise(resolve => { finish = resolve; });
  } }) } };
  const workspace = controlledWorkspace(flow, [], () => clicks >= 11);
  await workspace.command({ action: 'take' });
  await workspace.command({ action: 'record' });
  const click = workspace.command({ action: 'tap', target: 'Increment' });
  await assert.rejects(workspace.command({ action: 'release' }), /WORKSPACE_BUSY/);
  await assert.rejects(workspace.command({ action: 'stop' }), /WORKSPACE_BUSY/);
  finish(); await click;
  for (let index = 1; index < 11; index++) await workspace.command({ action: 'tap', target: 'Increment' });
  await assert.rejects(workspace.command({ action: 'tap', target: 'Increment' }), /WORKSPACE_RECORDING_LIMIT/);
  assert.equal(clicks, 11);
});

for (const invalidation of ['closed', 'scopeFailure']) {
  test(`stop and release remain available after ${invalidation}, but execution does not`, async () => {
    const flow = { ready: true, page: { isClosed: () => false, frames: () => [] } };
    const workspace = controlledWorkspace(flow);
    await workspace.command({ action: 'take' });
    await workspace.command({ action: 'record' });
    if (invalidation === 'closed') flow.page.isClosed = () => true;
    else flow.state = { scopeFailure: 'navigation_origin_not_allowed' };
    assert.deepEqual(await workspace.command({ action: 'stop' }), { steps: [] });
    await workspace.command({ action: 'release' });
    await assert.rejects(workspace.execute(async () => {}), /WORKSPACE_UNAVAILABLE/);
  });
}

test('page recording refuses control or a private snapshot without a verified native owner', async () => {
  const page = { isClosed: () => false, frames: () => [], off() {} };
  const flow = { page, manualOnly: true, ready: true, workspaceTransport: 'screenshot' };
  const workspace = new FlowWorkspace(flow);
  await assert.rejects(workspace.command({ action: 'take' }), /WORKSPACE_REMOTE_UNAVAILABLE/);
  await assert.rejects(workspace.domainCommand({ type: 'domainPending' }), /DOMAIN_INVALID|DOMAIN_UNVERIFIED/);
  await assert.rejects(workspace.workspaceState({ readyText: 'Dashboard' }), /SESSION_SNAPSHOT_REJECTED/);
  await assert.rejects(workspace.renewConnection(), /WORKSPACE_KEEPALIVE_REJECTED/);
});

test('explicit screenshot mode cannot turn disabled egress into a Direct open or a public page view', async () => {
  const environment = { HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT: 'screenshot', HERTZBEAT_BROWSER_EGRESS_MODE: 'disabled' };
  const workspace = new FlowWorkspace({ page: { isClosed: () => false }, ready: true }, { environment });
  assert.throws(() => workspace.assertExecutable({ phase: 'open', manualOnly: true }), /DOMAIN_UNVERIFIED/);
  await workspace.command({ action: 'take' });
  await assert.rejects(workspace.command({ action: 'view' }), /WORKSPACE_REMOTE_UNAVAILABLE/);
  await assert.rejects(workspace.command({ action: 'interact' }), /WORKSPACE_REMOTE_UNAVAILABLE/);
});

test('document grants use only the private collector method; failed policy work preserves the recorder prefix', async () => {
  const calls = [], steps = [{ type: 'tap', target: 'Owned increment' }];
  const flow = { manualOnly: true, url: 'https://example.test/', ready: true,
    page: { isClosed: () => false, frames: () => [], url: () => 'https://example.test/' },
    desktop: { take: async () => ({}), release: async () => calls.push('desktop-release'), view: () => ({ provider: 'neko' }) },
    originPolicy: { pending: () => ({ intents: [] }), apply: async () => { calls.push('policy-apply');throw Error('DOMAIN_INVALID'); },
      release: async () => calls.push('policy-release'), close: async () => calls.push('policy-close') } };
  const workspace = new FlowWorkspace(flow, { recorder: { start: async () => {}, cancel: async () => calls.push('recorder-cancel'), stop: async () => ({ steps }) } });
  await workspace.command({ action: 'take' });await workspace.command({ action: 'record' });
  await assert.rejects(workspace.command({ action: 'domainApply', origin: 'https://unknown.test' }), /INVALID_WORKSPACE_COMMAND/);
  assert.equal(calls.includes('policy-apply'), false);
  await assert.rejects(workspace.domainCommand({ type: 'domainApply' }), /DOMAIN_INVALID/);
  assert.equal(calls.includes('recorder-cancel'), false);
  assert.deepEqual((await workspace.command({ action: 'stop' })).steps, steps);
  await workspace.command({ action: 'release' });
  assert(calls.indexOf('policy-release') < calls.indexOf('desktop-release'));
});

test('manual takeover remains available cross-origin while new recording retains the original replay scope', async () => {
  let started = 0;
  const flow = { manualOnly: true, url: 'https://example.test/', ready: true,
    page: { isClosed: () => false, frames: () => [], url: () => 'https://example.test./' },
    desktop: { take: async () => ({}), view: () => ({ provider: 'neko' }) }, originPolicy: {} };
  const workspace = new FlowWorkspace(flow, { recorder: { start: async () => { started++; }, cancel: async () => {} } });
  await workspace.command({ action: 'take' });
  const result = await workspace.command({ action: 'record' });
  assert.equal(result.recordingError, 'WORKSPACE_RECORDING_UNSUPPORTED');assert.equal(started, 0);
});

test('trusted target approvals remain reachable during a paused interactive execution without releasing its busy fence', async () => {
  let finish, closed = 0;
  const flow = { page: { isClosed: () => false }, desktop: {}, ready: true,
    originPolicy: { capability: { mode: 'managed-target-v1' }, executionMode: 'INTERACTIVE',
      pending: async () => ({ intents: [] }), apply: async () => { throw new Error('DOMAIN_STALE'); },
      close: async () => { closed++; } } };
  const workspace = new FlowWorkspace(flow);
  const running = workspace.execute(() => new Promise(resolve => { finish = resolve; }), {});
  try {
    assert.deepEqual(await workspace.domainCommand({ type: 'domainPending' }), { intents: [] });
    await assert.rejects(workspace.command({ action: 'take' }), /WORKSPACE_BUSY/);
    await assert.rejects(workspace.domainCommand({ type: 'domainApply' }), /DOMAIN_STALE/);
    assert.equal(closed, 0);
    await assert.rejects(workspace.command({ action: 'take' }), /WORKSPACE_BUSY/);
  } finally { finish(); await running; }
  workspace.assertExecutable({});
});

test('an overlapping policy ACK has its own busy fence and cannot latch execution busy after completion', async () => {
  let complete, acknowledge;
  const flow = { page: { isClosed: () => false }, desktop: {}, ready: true,
    originPolicy: { capability: { mode: 'managed-target-v1' }, executionMode: 'INTERACTIVE',
      apply: () => new Promise(resolve => { acknowledge = resolve; }) } };
  const workspace = new FlowWorkspace(flow);
  const execution = workspace.execute(() => new Promise(resolve => { complete = resolve; }), {});
  const update = workspace.domainCommand({ type: 'domainApply' });
  complete(); await execution;
  assert.throws(() => workspace.assertExecutable({}), /WORKSPACE_BUSY/);
  acknowledge({ status: 'APPLIED' }); await update;
  assert.doesNotThrow(() => workspace.assertExecutable({}));
});

test('pending policy RPC keeps its fence through async rejection and closes an unverified policy', async () => {
  let reject, closed = 0;
  const flow = { page: { isClosed: () => false }, desktop: {}, ready: true,
    originPolicy: { capability: { mode: 'managed-target-v1' }, executionMode: 'INTERACTIVE',
      pending: () => new Promise((resolve, fail) => { reject = fail; }), close: async () => { closed++; } } };
  const workspace = new FlowWorkspace(flow);
  const pending = workspace.domainCommand({ type: 'domainPending' });
  assert.throws(() => workspace.assertExecutable({}), /WORKSPACE_BUSY/);
  reject(new Error('DOMAIN_UNVERIFIED'));
  await assert.rejects(pending, /DOMAIN_UNVERIFIED/);
  assert.equal(closed, 1);
  assert.doesNotThrow(() => workspace.assertExecutable({}));
});

test('workspace cleanup attempts every independent owner even when multiple owners reject', async () => {
  const calls = [];
  const owner = name => ({ close: async () => { calls.push(name); } });
  const workspace = new FlowWorkspace({
    originPolicy: { close: async () => { calls.push('policy'); throw new Error('DOMAIN_CLEANUP_PARTIAL'); } },
    egress: owner('egress'), policyStore: owner('policyStore'), desktop: owner('desktop'),
  }, { recorder: { cancel: async () => { calls.push('recorder'); throw new Error('RECORDER_CLEANUP_FAILED'); } } });
  await assert.rejects(workspace.close(), /DOMAIN_CLEANUP_PARTIAL/);
  assert.deepEqual([...calls].sort(), ['desktop', 'egress', 'policy', 'policyStore', 'recorder']);
});
