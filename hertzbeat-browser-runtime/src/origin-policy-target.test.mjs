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
import { HiddenPolicyTarget } from './origin-policy-target.mjs';

class Root extends EventEmitter {
  calls = []; noReply = false; detached = 0;
  async send(method, params = {}) {
    this.calls.push({ method, params });
    if (method === 'Target.createBrowserContext') return { browserContextId: 'owned-context' };
    if (method === 'Target.createTarget') return { targetId: 'owned-target' };
    if (method === 'Target.getTargetInfo') return { targetInfo: { type: 'other' } };
    if (method === 'Browser.getWindowForTarget') throw Error('No browser window for hidden target');
    if (method === 'Target.attachToTarget') return { sessionId: 'owned-session' };
    if (method === 'Target.sendMessageToTarget' && !this.noReply) {
      const message = JSON.parse(params.message);
      queueMicrotask(() => this.emit('Target.receivedMessageFromTarget', { sessionId: 'owned-session',
        message: JSON.stringify({ id: message.id, result: message.method === 'Runtime.evaluate' ? { result: { value: true } } : {} }) }));
    }
    return {};
  }
  async detach() { this.detached++; }
}

test('management stays in a windowless target and owns only its private context', async () => {
  const root = new Root(), target = new HiddenPolicyTarget();
  await target.open({ newBrowserCDPSession: async () => root, isConnected: () => true });
  assert.equal(target.available, true);assert.equal(await target.evaluate(() => true), true);
  const creation = root.calls.find(call => call.method === 'Target.createTarget').params;
  assert.deepEqual(creation, { url: 'chrome://policy', browserContextId: 'owned-context', background: true, hidden: true });
  assert.equal(root.calls.some(call => /activateTarget|bringToFront/.test(call.method)), false);
  await target.close();await target.close();assert.equal(root.detached, 1);assert.equal(target.available, false);
  assert.deepEqual(root.calls.find(call => call.method === 'Target.disposeBrowserContext').params, { browserContextId: 'owned-context' });
});

test('cancellation before allocation resolves still cleans the late private session', async () => {
  let finish;const root = new Root(), target = new HiddenPolicyTarget();
  const opening = target.open({ newBrowserCDPSession: () => new Promise(resolve => { finish = resolve; }), isConnected: () => true });
  await target.close();finish(root);
  await assert.rejects(opening, /DOMAIN_UNVERIFIED/);assert.equal(root.detached, 1);
});

test('missing private CDP acknowledgements are bounded and never become success', async () => {
  const root = new Root(), target = new HiddenPolicyTarget();
  await target.open({ newBrowserCDPSession: async () => root, isConnected: () => true });root.noReply = true;
  await assert.rejects(target.evaluate(() => true, undefined, 5), /^Error: DOMAIN_UNVERIFIED$/);
  await target.close();assert.equal(target.available, false);
});
