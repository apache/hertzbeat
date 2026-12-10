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
import { waitForAuthentication } from './auth-session.mjs';
const session = { loginUrl: 'https://fixture.invalid/', readyText: 'Ready' };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function page({ count = async () => 0, visible = async () => true, closed = () => false } = {}) {
  return { isClosed: closed, url: () => session.loginUrl, frames: () => [{ locator: () => ({ count }) }],
    getByText: () => ({ filter: () => ({ first: () => ({ isVisible: visible }) }) }) };
}
async function bounded(promise, ms = 150) {
  let timer;
  try { return await Promise.race([promise, new Promise(resolve => { timer = setTimeout(() => resolve('unbounded'), ms); })]); }
  finally { clearTimeout(timer); }
}

test('late positive evidence cannot authenticate after the absolute deadline', async () => {
  const started = performance.now();
  const result = await waitForAuthentication(page({ visible: async () => { await delay(80); return true; } }), session, 5);
  assert.equal(result, false);
  assert(performance.now() - started < 60);
});

test('a permanently pending read times out without concurrent or follow-on probes', async () => {
  let counts = 0, visible = 0;
  const result = await bounded(waitForAuthentication(page({ count: () => { counts++; return new Promise(() => {}); },
    visible: async () => { visible++; return true; } }), session, 10));
  assert.equal(result, false); assert.equal(counts, 1); assert.equal(visible, 0);
});

test('closing the page cancels an in-flight read before a long deadline', async () => {
  let closed = false;
  const timer = setTimeout(() => { closed = true; }, 10);
  try {
    assert.equal(await bounded(waitForAuthentication(page({ count: () => new Promise(() => {}), closed: () => closed }), session, 10_000)), false);
  } finally { clearTimeout(timer); }
});

test('late count completion starts no new read, and late rejection is consumed', async () => {
  let visible = 0;
  assert.equal(await waitForAuthentication(page({ count: async () => { await delay(40); return 0; },
    visible: async () => { visible++; return true; } }), session, 5), false);
  await delay(60); assert.equal(visible, 0);
  assert.equal(await waitForAuthentication(page({ count: async () => { await delay(40); throw new Error('late CDP rejection'); } }), session, 5), false);
  await delay(60);
});

test('normal pending readiness succeeds, but visible challenge and wrong origin do not', async () => {
  let reads = 0;
  assert.equal(await waitForAuthentication(page({ visible: async () => ++reads > 1 }), session, 500), true);
  assert.equal(reads, 2);
  assert.equal(await waitForAuthentication(page({ count: async () => 1 }), session, 500), false);
  const wrong = page(); wrong.url = () => 'https://other.invalid/';
  assert.equal(await waitForAuthentication(wrong, session, 500), false);
});
