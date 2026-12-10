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
import { assertSingleOriginFrames } from './target-scope.mjs';
const target = 'https://fixture.invalid/';
const clear = { sources: [], incomplete: false, opaque: false };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function page(probe) { return { isClosed: () => false, locator: () => ({ evaluateAll: probe }) }; }

test('a pending frame-scope read expires instead of authorizing an uninspected page', async () => {
  const started = performance.now();
  await assert.rejects(assertSingleOriginFrames(page(() => new Promise(() => {})), target, 10), { code: 'RUNTIME_TIMEOUT' });
  assert(performance.now() - started < 150);
});

test('late frame probe completion starts no second CDP read and late rejection is consumed', async () => {
  let reads = 0;
  await assert.rejects(assertSingleOriginFrames(page(async () => { reads++; await delay(40); return clear; }), target, 5), { code: 'RUNTIME_TIMEOUT' });
  await delay(60); assert.equal(reads, 1);
  await assert.rejects(assertSingleOriginFrames(page(async () => { await delay(40); throw new Error('late rejection'); }), target, 5), { code: 'RUNTIME_TIMEOUT' });
  await delay(60);
});

test('frame inspection fails closed on exceptions, invalid budgets and foreign declarations', async () => {
  await assert.rejects(assertSingleOriginFrames(page(async () => { throw new Error('context destroyed'); }), target, 100), /context destroyed/);
  await assert.rejects(assertSingleOriginFrames(page(async () => clear), target, 0), { code: 'RUNTIME_TIMEOUT' });
  await assert.rejects(assertSingleOriginFrames(page(async () => ({ ...clear, sources: ['https://foreign.invalid/'] })), target, 100), /frame_origin_not_allowed/);
  await assertSingleOriginFrames(page(async () => ({ ...clear, sources: ['https://fixture.invalid/child', 'about:blank#inherited'] })), target, 100);
});


test('unreadable frame documents remain incomplete and opaque sandboxes never authorize', async () => {
  await assert.rejects(assertSingleOriginFrames(page(async () => ({ ...clear, incomplete: true })), target, 10), { code: 'RUNTIME_TIMEOUT' });
  await assert.rejects(assertSingleOriginFrames(page(async () => ({ ...clear, opaque: true })), target, 100), /frame_origin_not_allowed/);
});
