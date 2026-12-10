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
import { NativeDocumentPolicy } from './origin-policy-browser.mjs';
import { OriginPolicySession } from './origin-policy.mjs';

async function fixture(reloadAccepted) {
  const session = new EventEmitter();
  let dispatched = 0, completionWaits = 0;
  const blocked = { id: 'main-frame', loaderId: 'blocked-loader', unreachableUrl: 'https://example.test/submit' };
  session.send = async method => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: blocked } };
    if (method === 'Page.reload') {
      if (!reloadAccepted) throw Error('Loader changed before reload');
      dispatched++;
    }
    return {};
  };
  session.detach = async () => {};
  const page = new EventEmitter();
  page.isClosed = () => false;
  page.opener = async () => null;
  page.waitForEvent = async () => { completionWaits++;throw Error('DOMContentLoaded timeout after accepted dispatch'); };
  const context = new EventEmitter();
  context.pages = () => [];
  context.newCDPSession = async () => session;
  const native = new NativeDocumentPolicy({ browser: {}, context, store: {} });
  const owner = { capability: { provider: 'linux-namespace-smokescreen', mode: 'namespace', status: 'VERIFIED',
    generation: randomUUID(), networkPolicyFingerprint: 'a'.repeat(64) }, close: async () => {} };
  // Policy-file ACK is outside this regression; the actual CDP intent/resume adapter remains under test.
  const adapter = { available: true, observe: (...args) => native.observe(...args), apply: async () => {}, close: () => native.close() };
  const deadline = Date.now() + 60_000;
  const policy = new OriginPolicySession({ native: adapter, owner, deadline });
  const command = { binding: { leaseId: randomUUID(), contextId: randomUUID(), deadline }, seq: 1, nonce: randomUUID(),
    epoch: { bindingId: randomUUID(), permanent: '0', session: '0' }, intentId: null, allowlist: [] };
  await policy.apply(command);
  await native.ready(page);
  const intent = policy.pending(command.binding).intents[0];
  assert(intent);
  return { policy, command: { ...command, seq: 2, nonce: randomUUID(), intentId: intent.intentId, allowlist: [intent.origin] },
    dispatched: () => dispatched, completionWaits: () => completionWaits };
}

test('accepted loader-atomic continuation acknowledges dispatch without waiting for document completion', async () => {
  const f = await fixture(true);
  try {
    const reply = await f.policy.apply(f.command);
    assert.equal(reply.status, 'APPLIED');
    assert.equal(f.dispatched(), 1);
    assert.equal(f.completionWaits(), 0);
    assert.deepEqual(await f.policy.apply(f.command), reply);
    assert.equal(f.dispatched(), 1);
  } finally { await f.policy.close(); }
});

test('rejected loader-atomic continuation remains a policy sync requiring manual retry', async () => {
  const f = await fixture(false);
  try {
    const reply = await f.policy.apply(f.command);
    assert.equal(reply.status, 'SYNCED');
    assert.equal(f.dispatched(), 0);
    assert.equal(f.completionWaits(), 0);
  } finally { await f.policy.close(); }
});
