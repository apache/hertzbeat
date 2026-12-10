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
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// Exercise the launcher's actual private nativeRequest without spawning its privileged main.
const source = await readFile(new URL('./browser-egress-launcher.mjs', import.meta.url), 'utf8');
const requestSource = source.slice(source.indexOf('function nativeRequest(command)'), source.indexOf('\nlet control,'));
function fixture({ expiry = Date.now() + 20000, responseMs, timers } = {}) {
  const pending = new Map(), stages = [], writes = [];
  let finished = 0, stopping = false;
  const sandbox = { nativeReplies: pending, nativeRootDeadline: expiry, Date, JSON, Promise, Error,
    setTimeout: timers ?? setTimeout, clearTimeout,
    get stopping() { return stopping; },
    control: { write: value => stages.push(value) },
    finish: () => { finished++; stopping = true; for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error()); } pending.clear(); },
    nativeControl: { write: text => {
      writes.push(JSON.parse(text));
      if (responseMs !== undefined) setTimeout(() => {
        const entry = pending.get(JSON.parse(text).id);
        if (entry) { clearTimeout(entry.timer); pending.delete(JSON.parse(text).id); entry.resolve({ applied: true }); }
      }, responseMs);
    } },
  };
  vm.runInNewContext(requestSource, sandbox);
  return { request: command => sandbox.nativeRequest(command), pending, stages, writes, finish: sandbox.finish,
    finished: () => finished, expiry: () => sandbox.nativeRootDeadline };
}

test('actual relay accepts a valid inspect response after 3800ms', async () => {
  const f = fixture({ responseMs: 3800 });
  const reply = await f.request({ id: 'slow', type: 'inspect' });
  assert.equal(reply.applied, true);
  assert.equal(f.finished(), 0);
  assert.equal(f.pending.size, 0);
});

test('relay budgets preserve non-inspect ceiling, root clamp and shorter apply binding', async () => {
  const observed = [];
  const f = fixture({ timers: (fn, ms) => { observed.push(ms); return setTimeout(fn, 20000); } });
  const tasks = [];
  for (const command of [{ id: 'a', type: 'inspect' }, { id: 'b', type: 'pending' },
    { id: 'c', type: 'apply', policy: { binding: { expiresAt: Date.now() + 500 } } },
    { id: 'd', type: 'inspect' }, { id: 'e', type: 'apply', policy: { binding: { expiresAt: Date.now() + 10000 } } }]) {
    tasks.push(f.request(command).catch(() => {}));
  }
  assert.equal(observed[0], 5000);
  assert.equal(observed[1], 3000);
  assert(observed.slice(2).every(ms => ms > 0 && ms <= 500));
  f.finish(); await Promise.all(tasks);
  assert.equal(f.pending.size, 0);
});

test('expired root and finish prevent new native writes', async () => {
  const expired = fixture({ expiry: Date.now() - 1 });
  await assert.rejects(expired.request({ id: 'expired', type: 'inspect' }));
  assert.equal(expired.writes.length, 0);
  const f = fixture(); f.finish();
  await assert.rejects(f.request({ id: 'closed', type: 'inspect' }));
  assert.equal(f.writes.length, 0);
});

test('relay timeout is bounded, clears pending and emits only fixed stage', async () => {
  const f = fixture({ expiry: Date.now() + 50 });
  await assert.rejects(f.request({ id: 'timeout', type: 'inspect' }));
  assert.equal(f.finished(), 1);
  assert.equal(f.pending.size, 0);
  assert.deepEqual(f.stages, ['STAGE:RELAY_NATIVE_TIMEOUT\n']);
});
