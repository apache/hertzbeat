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

// Diagnostic reproduction: no browser, service, network or persisted session.
test('delayed approval polling rejects stop/frame only while its fence is held, and never calls recorder stop', async () => {
  let finish, stops = 0;
  const flow = { ready: true, page: { isClosed: () => false, frames: () => [] } };
  const workspace = new FlowWorkspace(flow, { recorder: {
    start: async () => {}, stop: async () => { stops++; return { steps: [{ type: 'tap', target: 'Owned increment' }] }; }
  } });
  await workspace.command({ action: 'take' });
  await workspace.command({ action: 'record' });
  flow.desktop = { view: () => ({ provider: 'neko' }) };
  flow.originPolicy = { capability: { mode: 'managed-target-v1' }, executionMode: 'INTERACTIVE',
    pending: () => new Promise(resolve => { finish = resolve; }) };
  for (let index = 0; index < 3; index++) {
    const poll = workspace.domainCommand({ type: 'domainPending' });
    await assert.rejects(workspace.command({ action: 'frame' }), /WORKSPACE_BUSY/);
    await assert.rejects(workspace.command({ action: 'stop' }), /WORKSPACE_BUSY/);
    assert.equal(stops, 0);
    finish({ intents: [] }); await poll;
  }
  assert.equal((await workspace.command({ action: 'stop' })).steps.length, 1);
  assert.equal(stops, 1);
});
