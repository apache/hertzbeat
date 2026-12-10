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
import { createTargetCommandQueue } from './target-command-queue.mjs';
const error = code => Object.assign(new Error(code), { code });
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function setup(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let expired = 0;
  const queue = createTargetCommandQueue({ error, onExpired: () => { expired++; } });
  return { queue, expired: () => expired };
}
test('two serial native inspections each get their own unchanged wire budget', async t => {
  const { queue } = setup(t); const sent = [];
  const inspect = id => queue.run(() => new Promise((resolve, reject) => {
    sent.push(id);
    const timeout = setTimeout(() => reject(error('WIRE_TIMEOUT')), 5500);
    setTimeout(() => { clearTimeout(timeout); resolve(id); }, 4000);
  }), 30000);
  const a = inspect('a'); const b = inspect('b');
  await flush(); assert.deepEqual(sent, ['a']);
  t.mock.timers.tick(4000); await flush(); assert.equal(await a, 'a'); assert.deepEqual(sent, ['a', 'b']);
  t.mock.timers.tick(4000); await flush(); assert.equal(await b, 'b');
});
test('holds FIFO through asynchronous policy commit and bounds admission', async t => {
  const { queue } = setup(t); let release; const order = [];
  const active = queue.run(async () => { order.push('apply'); await new Promise(r => { release = r; }); order.push('commit'); }, 30000);
  const waiting = Array.from({ length: 4 }, (_, i) => queue.run(() => order.push(i), 30000));
  await assert.rejects(queue.run(() => assert.fail('overflow ran'), 30000), { code: 'BROWSER_EGRESS_TARGET_LIMIT' });
  await flush(); assert.deepEqual(order, ['apply']); release(); await active; await Promise.all(waiting);
  assert.deepEqual(order, ['apply', 'commit', 0, 1, 2, 3]);
});
test('queue wait timeout never sends and does not expire active authority', async t => {
  const { queue, expired } = setup(t); let release;
  const active = queue.run(() => new Promise(r => { release = r; }), 30000);
  const waiting = assert.rejects(queue.run(() => assert.fail('expired queue ran'), 30000), { code: 'BROWSER_EGRESS_TARGET_QUEUE_TIMEOUT' });
  await flush(); t.mock.timers.tick(5500); await flush(); await waiting; assert.equal(expired(), 0);
  release(); await active;
});
test('root deadline rejects active and queued work, stops draining and expires authority', async t => {
  const { queue, expired } = setup(t);
  const active = assert.rejects(queue.run(() => new Promise(() => {}), 1100), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
  const waiting = assert.rejects(queue.run(() => assert.fail('ran after root'), 30000), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
  await flush(); t.mock.timers.tick(100); await flush(); await Promise.all([active, waiting]); assert.equal(expired(), 1);
  await assert.rejects(queue.run(() => assert.fail(), 30000));
});
test('close immediately settles all work and never drains after delayed completion', async t => {
  const { queue } = setup(t); let release;
  const active = assert.rejects(queue.run(() => new Promise(r => { release = r; }), 30000), { code: 'BROWSER_EGRESS_CLOSED' });
  const waiting = assert.rejects(queue.run(() => assert.fail(), 30000), { code: 'BROWSER_EGRESS_CLOSED' });
  await flush(); queue.close(); await Promise.all([active, waiting]); release(); await flush();
});
test('an earlier apply shortening root cannot let queued work retain the old deadline', async t => {
  const { queue, expired } = setup(t); let release; let current = 30000;
  const apply = queue.run(async () => { await new Promise(r => { release = r; }); current = 1000; }, current);
  const next = assert.rejects(queue.run(() => assert.fail('expired operation sent'), current, () => current), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
  await flush(); release(); await apply; await next; assert.equal(expired(), 1);
});
test('operation failure releases FIFO without reordering or leaving unresolved entries', async t => {
  const { queue } = setup(t); const order = [];
  const a = assert.rejects(queue.run(() => { order.push('a'); throw error('DENIED'); }, 30000), { code: 'DENIED' });
  const b = queue.run(() => { order.push('b'); return 2; }, 30000);
  await a; assert.equal(await b, 2); assert.deepEqual(order, ['a', 'b']);
});
test('fail-closed transport shutdown preserves the specific observed failure', async t => {
  const { queue } = setup(t);
  const a = assert.rejects(queue.run(() => new Promise(() => {}), 30000), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
  await flush(); queue.close(error('BROWSER_EGRESS_TARGET_UNCONFIRMED')); await a;
});
for (const cause of ['close', 'root']) test(`late apply cleanup cannot commit after ${cause}`, async t => {
  const { queue } = setup(t); let cleanup; let committed = false;
  const pending = assert.rejects(queue.run(async assertActive => {
    await new Promise(resolve => { cleanup = resolve; });
    assertActive();
    committed = true;
  }, 1100));
  await flush();
  if (cause === 'close') queue.close(); else t.mock.timers.tick(100);
  await pending; cleanup(); await flush(); assert.equal(committed, false);
});
test('waiting root expiry remains unconfirmed rather than queue timeout', async t => {
  const { queue, expired } = setup(t);
  const active = assert.rejects(queue.run(() => new Promise(() => {}), 30000), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
  const waiting = assert.rejects(queue.run(() => assert.fail('expired root dispatched'), 1100), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
  await flush(); t.mock.timers.tick(100); await flush(); await Promise.all([active, waiting]); assert.equal(expired(), 1);
});
test('third request behind two valid four-second operations hits wait bound without dispatch', async t => {
  const { queue, expired } = setup(t); const sent = [];
  const operation = id => () => new Promise(resolve => { sent.push(id); setTimeout(resolve, 4000); });
  const a = queue.run(operation('a'), 30000);
  const b = queue.run(operation('b'), 30000);
  const c = assert.rejects(queue.run(operation('c'), 30000), { code: 'BROWSER_EGRESS_TARGET_QUEUE_TIMEOUT' });
  await flush(); t.mock.timers.tick(4000); await flush(); await a;
  t.mock.timers.tick(1500); await flush(); await c;
  assert.deepEqual(sent, ['a', 'b']); assert.equal(expired(), 0);
  t.mock.timers.tick(2500); await flush(); await b;
});
test('active wire timeout retains its existing unconfirmed code', async t => {
  const { queue } = setup(t);
  const pending = assert.rejects(queue.run(() => new Promise((resolve, reject) => {
    setTimeout(() => reject(error('BROWSER_EGRESS_TARGET_UNCONFIRMED')), 5500);
  }), 30000), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
  await flush(); t.mock.timers.tick(5500); await flush(); await pending;
});
