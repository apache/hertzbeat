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
const { replaySemanticStep } = await import(process.env.SEMANTIC_REPLAY_MODULE ?? './semantic-replay.mjs');
const step = { type: 'drag', target: 'drag', locator: { kind: 'id', name: 'drag' }, dx: 40, dy: 20 };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function fixture(closeMode = 'closed', lateReject = false) {
  let enteredDown, enteredClose;
  const downReached = new Promise(resolve => { enteredDown = resolve; });
  const closeReached = new Promise(resolve => { enteredClose = resolve; });
  const calls = []; let closed = false, evaluations = 0;
  const locator = { waitFor: async () => {}, evaluate: async () => ++evaluations === 1 ? 'https://fixture.invalid' : { kind: 'tap' },
    scrollIntoViewIfNeeded: async () => {}, boundingBox: async () => ({ x: 10, y: 20, width: 100, height: 60 }) };
  const page = { url: () => 'https://fixture.invalid/', locator: () => locator, isClosed: () => closed,
    close: async options => {
      calls.push(['close', options]); enteredClose();
      if (closeMode === 'pending') return new Promise(() => {});
      if (closeMode === 'rejected') throw new Error('close failed');
      if (closeMode === 'closed') { await delay(15); closed = true; }
    },
    mouse: { move: async (...args) => { calls.push(['move', ...args]); },
      down: async () => { calls.push(['down']); enteredDown(); await delay(80); if (lateReject) throw new Error('late dispatch'); },
      up: async () => { calls.push(['up']); } } };
  return { page, calls, downReached, closeReached };
}
for (const mode of ['closed', 'rejected', 'pending', 'not-confirmed']) test(`expired drag stops subsequent input and handles page close ${mode}`, { timeout: 2000 }, async t => {
  // Logical time isolates the owned-action budget from scheduler delays during locator setup.
  // The runner timeout remains real so a broken ownership handshake cannot hang this test.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0; t.mock.method(performance, 'now', () => now);
  const tick = ms => { now += ms; t.mock.timers.tick(ms); };
  const { page, calls, downReached, closeReached } = fixture(mode, mode === 'rejected'); let aborts = 0;
  const start = performance.now();
  const rejected = assert.rejects(replaySemanticStep(page, step, page.url(), 10, { onAbortFailure: async () => { aborts++; } }),
    error => error.code === 'RUNTIME_TIMEOUT' && error.skipEvidence === true);
  await downReached;
  assert.equal(calls.filter(call => call[0] === 'down').length, 1, 'Owned drag enters mouse.down before the test advances the deadline');
  tick(10); await closeReached;
  tick(mode === 'closed' ? 15 : 250);
  await rejected;
  assert(performance.now() - start < 500, 'Logical action plus closure budget stays below 500ms, not a wall-clock claim');
  assert.equal(aborts, mode === 'closed' ? 0 : 1);
  if (mode === 'closed') assert.equal(page.isClosed(), true);
  tick(100); await new Promise(setImmediate);
  assert.equal(calls.filter(call => call[0] === 'move').length, 1);
  assert.equal(calls.filter(call => call[0] === 'up').length, 0);
  assert.deepEqual(calls.find(call => call[0] === 'close')[1], { runBeforeUnload: false });
});

test('a successful raw drag preserves geometry, eight movement steps and release', { timeout: 2000 }, async () => {
  const { page, calls } = fixture();
  await replaySemanticStep(page, step, page.url(), 500);
  assert.deepEqual(calls, [['move', 60, 50], ['down'], ['move', 100, 70, { steps: 8 }], ['up']]);
  assert.equal(page.isClosed(), false);
});
