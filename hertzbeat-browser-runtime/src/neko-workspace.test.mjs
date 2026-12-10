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
import { browserLaunchOptions } from './browser-launch.mjs';

test('managed desktop launches the same sandboxed browser on its private display', () => {
  const options = browserLaunchOptions({ PATH: '/usr/bin', DISPLAY: ':92', XAUTHORITY: '/old',
    HERTZBEAT_BROWSER_EXECUTABLE_PATH: '/usr/bin/chromium', MIDSCENE_MODEL_API_KEY: 'private' },
  { display: ':109', xauthority: '/private/session/Xauthority' });
  assert.equal(options.headless, false);
  assert.equal(options.chromiumSandbox, true);
  assert.equal(options.executablePath, '/usr/bin/chromium');
  assert.equal(options.env.DISPLAY, ':109');
  assert.equal(options.env.XAUTHORITY, '/private/session/Xauthority');
  assert.equal(options.env.MIDSCENE_MODEL_API_KEY, undefined);
  assert(options.args.includes('--kiosk'));
  assert(!options.args.includes('--no-sandbox'));
});

function workspaceFixture({ release = async () => {} } = {}) {
  const events = [];
  const descriptor = { provider: 'neko', sessionId: 'private-session', serverUrl: 'http://127.0.0.1:12345',
    token: 'short-lived-token', width: 1280, height: 720 };
  const page = { isClosed: () => false, frames: () => [], mouse: { up: async () => {} }, keyboard: { up: async () => {} } };
  const flow = { page, ready: true, desktop: {
    take: async () => { events.push('take'); return descriptor; },
    view: () => descriptor,
    release: async () => { events.push('revoke'); await release(); },
    connected: async () => true,
    close: async () => { events.push('close'); },
  } };
  const recorder = { start: async input => { assert.equal(input, page); events.push('record'); },
    stop: async () => { events.push('stop'); return { steps: [{ type: 'tap', target: 'Apply' }] }; },
    progress: () => ({ steps: [] }), snapshot: async () => ({ steps: [] }), cancel: async () => { events.push('cancel'); } };
  return { workspace: new FlowWorkspace(flow, { recorder, privacyGuard: () => ({ start: async () => {}, stop: async () => {} }) }), events, descriptor, flow };
}

test('Neko takeover carries only its session descriptor and recording uses the executor page', async () => {
  const { workspace, events, descriptor } = workspaceFixture();
  await assert.rejects(workspace.renewConnection(), /WORKSPACE_KEEPALIVE_REJECTED/);
  assert.deepEqual(await workspace.command({ action: 'take' }), { desktop: descriptor });
  await workspace.renewConnection();
  assert.deepEqual(await workspace.command({ action: 'view' }), { desktop: descriptor });
  assert.deepEqual(await workspace.command({ action: 'frame' }), { desktop: descriptor });
  await workspace.command({ action: 'record' });
  assert.deepEqual(await workspace.command({ action: 'view' }), { desktop: descriptor, steps: [] });
  assert.deepEqual(await workspace.command({ action: 'frame' }), { desktop: descriptor, steps: [] });
  await assert.rejects(workspace.command({ action: 'interact', interaction: {} }), /WORKSPACE_TRANSPORT_MISMATCH/);
  assert.deepEqual(await workspace.command({ action: 'stop' }), { steps: [{ type: 'tap', target: 'Apply' }], desktop: descriptor });
  await workspace.command({ action: 'release' });
  await assert.rejects(workspace.renewConnection(), /WORKSPACE_KEEPALIVE_REJECTED/);
  await workspace.execute(async () => events.push('execute'));
  assert(events.indexOf('revoke') < events.indexOf('execute'));
});

test('connection renewal rejects screenshot transport and disconnected Neko viewers', async () => {
  const screenshot = new FlowWorkspace({ page: { isClosed: () => false }, ready: true });
  await screenshot.command({ action: 'take' });
  await assert.rejects(screenshot.renewConnection(), /WORKSPACE_KEEPALIVE_REJECTED/);
  const { workspace, flow } = workspaceFixture();
  await workspace.command({ action: 'take' });
  flow.desktop.connected = async () => false;
  await assert.rejects(workspace.renewConnection(), /WORKSPACE_KEEPALIVE_REJECTED/);
});

test('remote revocation failure blocks execution and disposal still closes transport', async () => {
  const { workspace, events } = workspaceFixture({ release: async () => { throw new Error('WORKSPACE_REMOTE_UNAVAILABLE'); } });
  await workspace.command({ action: 'take' });
  await assert.rejects(workspace.command({ action: 'release' }), /WORKSPACE_REMOTE_UNAVAILABLE/);
  await assert.rejects(workspace.execute(async () => events.push('execute')), /WORKSPACE_HUMAN_CONTROL|WORKSPACE_ACTION_UNCONFIRMED/);
  await workspace.close();
  assert(events.includes('close'));
  assert(!events.includes('execute'));
});
