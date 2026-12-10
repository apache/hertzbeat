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
import { spawn } from 'node:child_process';

for (const mode of ['closed-page', 'sensitive', 'full-evidence-budget', 'close-rejected', 'cleanup-hung', 'all-hung']) {
  test(`shutdown borrows unused evidence budget without extending its deadline: ${mode}`, async () => {
    const module = new URL('./runtime-shutdown.mjs', import.meta.url).href;
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { createRuntimeShutdown } from ${JSON.stringify(module)};
      const mode = ${JSON.stringify(mode)};
      const timers = [];
      const nativeTimeout = globalThis.setTimeout;
      globalThis.setTimeout = (callback, delay, ...args) => { timers.push(delay); return nativeTimeout(callback, delay, ...args); };
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const never = () => new Promise(() => {});
      let connected = true, captures = 0, inputClosed = false;
      const full = mode === 'full-evidence-budget';
      const browser = {
        isConnected: () => connected,
        close: async () => {
          if (!inputClosed) throw Error('input not closed');
          if (mode === 'close-rejected') throw Error('close rejected');
          if (mode === 'all-hung') return never();
          await sleep(1200); connected = false;
        }
      };
      const owner = createRuntimeShutdown(() => ({
        browser, sensitive: mode === 'sensitive', path: '/unused-budget-probe.png',
        page: { isClosed: () => true, screenshot: () => { captures++; throw Error('unexpected screenshot'); } },
        capture: full ? never() : null, agent: full ? { destroy: never } : null,
        run: { runId: 'budget-probe', task: { id: 'probe' }, configRevision: 'probe' },
        progress: { started: Date.now(), steps: [], modelRequestsUsed: 0 }
      }));
      owner.configure({
        closeInput: () => { inputClosed = true; },
        cleanup: mode === 'cleanup-hung' ? never : async () => {},
        wrapResult: result => ({ ...result, captures, inputClosed, timers: [...timers] })
      });
      await new Promise(resolve => { process.once('message', resolve); process.send('ready'); });
      const first = owner.cancel();
      if (owner.cancel() !== first) throw Error('cancel not idempotent');
      await first;
    `], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    let started;
    const code = await new Promise((resolve, reject) => {
      let timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('fixture startup exceeded 10s')); }, 10000);
      child.once('message', message => {
        assert.equal(message, 'ready');
        clearTimeout(timer);
        started = performance.now();
        timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Collector 3s grace exceeded')); }, 3000);
        child.send('cancel');
      });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); resolve(code); });
    });
    assert.equal(code, 124, stderr);
    assert(performance.now() - started < 3000);
    const result = JSON.parse(stdout);
    assert.equal(result.timers[0], 2400, 'absolute watchdog remains 2400ms');
    assert.equal(result.captures, 0);
    assert.equal(result.inputClosed, true);
    assert.equal(result.screenshot, null);
    assert.equal(result.cleanupStatus, ['closed-page', 'sensitive'].includes(mode) ? 'COMPLETE' : 'PARTIAL');
    if (mode === 'full-evidence-budget') {
      assert.equal(result.reportStatus, 'FLUSH_TIMEOUT');
      assert.equal(result.timers[1], 900);
      assert.equal(result.timers[2], 250);
      assert(result.timers[3] <= 805, 'full evidence wait cannot borrow extra close budget');
    }
  });
}
