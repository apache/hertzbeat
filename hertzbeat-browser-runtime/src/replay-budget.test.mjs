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
import { replayBudget, replayWithBudget } from './replay-budget.mjs';

test('recorded steps share one deadline and reserve evidence time', async () => {
  let now = 100;
  const budget = replayBudget(30_000, now, () => now);
  const seen = [];
  const replay = async (...args) => { seen.push(args.at(-1)); now += 5000; };
  await replayWithBudget(replay, null, {}, '', budget);
  await replayWithBudget(replay, null, {}, '', budget);
  assert.deepEqual(seen, [27_000, 22_000]);
  now = 27_100;
  await assert.rejects(replayWithBudget(replay, null, {}, '', budget), { code: 'RUNTIME_TIMEOUT' });
  assert.equal(seen.length, 2);
  assert.equal(budget.capture(), 2000);
  now = 30_100;
  assert.equal(budget.capture(), 0);
});

test('short requests never extend total deadline or pass zero as a Playwright timeout', () => {
  let now = 0;
  const budget = replayBudget(1000, now, () => now);
  assert.equal(budget.action(), 500);
  now = 500;
  assert.throws(() => budget.action(), { code: 'RUNTIME_TIMEOUT' });
  assert.equal(budget.capture(), 400);
  now = 950;
  assert.equal(budget.capture(), 0);
});

test('locator and exhausted semantic deadlines retain timeout classification', async () => {
  for (const error of [Object.assign(new Error('waiting failed'), { name: 'TimeoutError' }), new Error('semantic_action_timeout')]) {
    await assert.rejects(replayWithBudget(async () => { throw error; }, null, {}, '', replayBudget(30_000, Date.now())),
      { code: 'RUNTIME_TIMEOUT' });
  }
  const failure = new Error('semantic_action_unsupported');
  await assert.rejects(replayWithBudget(async () => { throw failure; }, null, {}, '', replayBudget(30_000, Date.now())),
    error => error === failure && error.code === undefined);
});
