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
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const adapter of ['deterministic-test', 'production']) {
  for (const closeMode of ['rejected', 'pending', 'closed']) {
    test(`worker owns failed drag closure: ${adapter}/${closeMode}`, { timeout: 20000 }, async () => {
      const server = createServer((request, response) => {
        response.setHeader('content-type', 'text/html');
        response.end('<h1>Ready</h1><button id="drag">Drag</button>');
      });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      const target = `http://127.0.0.1:${server.address().port}/`;
      const artifactDir = await mkdtemp(join(tmpdir(), 'drag-owner-worker-'));
      const env = { ...process.env, HERTZBEAT_BROWSER_ARTIFACT_DIR: artifactDir };
      for (const key of Object.keys(env)) if (key.startsWith('MIDSCENE_')) delete env[key];
      if (adapter === 'production') delete env.HERTZBEAT_BROWSER_ADAPTER;
      else env.HERTZBEAT_BROWSER_ADAPTER = adapter;
      const source = `
        import { randomUUID } from 'node:crypto';
        import { runRequest } from ${JSON.stringify(new URL('./worker.mjs', import.meta.url).href)};
        const flow = {};
        const request = (phase, steps = []) => ({ protocolVersion: 2, runId: randomUUID(), timeoutMs: phase === 'check' ? 1000 : 5000,
          task: { id: 'drag-owner', url: ${JSON.stringify(target)}, phase, steps, readyText: 'Ready' } });
        for (const phase of ['open', 'ready']) {
          const result = await runRequest(request(phase), { flow });
          if (result.status !== 'PASSED') throw new Error('setup failed: ' + JSON.stringify(result));
        }
        const mark = name => process.stderr.write('DRAG_PROOF:' + name + '\\n');
        flow.page.mouse.move = async () => { mark('move'); };
        flow.page.mouse.down = async () => { mark('down'); await new Promise(resolve => setTimeout(resolve, 800)); };
        flow.page.mouse.up = async () => { mark('up'); };
        const originalPageClose = flow.page.close.bind(flow.page);
        flow.page.close = async () => { mark('page-close'); ${closeMode === 'pending' ? 'return new Promise(() => {});' : closeMode === 'closed' ? 'return originalPageClose();' : "throw new Error('synthetic page close failure');"} };
        flow.page.screenshot = async () => { mark('screenshot'); throw new Error('must not capture abandoned drag'); };
        const originalClose = flow.browser.close.bind(flow.browser);
        flow.browser.close = async () => { mark('owner-close'); return originalClose(); };
        const result = await runRequest(request('check', [{ type: 'drag', target: 'drag', locator: { kind: 'id', name: 'drag' }, dx: 40, dy: 20 }]), { flow });
        mark('unexpected-return'); process.stdout.write(JSON.stringify(result) + '\\n'); await flow.browser?.close(); process.exit(2);
      `;
      const child = spawn(process.execPath, ['--input-type=module', '-e', source], { env, stdio: ['pipe', 'pipe', 'pipe'] });
      const closed = once(child, 'close');
      let stdout = '', stderr = '';
      child.stdout.on('data', value => { stdout += value; });
      child.stderr.on('data', value => { stderr += value; });
      const watchdog = setTimeout(() => child.kill('SIGKILL'), 15000);
      try {
        const [code] = await closed;
        assert.equal(code, closeMode === 'closed' ? 2 : 124, stderr + stdout);
        const result = JSON.parse(stdout.trim().split('\n').at(-1));
        assert.equal(result.failureKind, 'RUNTIME_TIMEOUT');
        assert.equal(result.status, 'FAILED');
        assert.equal(result.artifactStatus, 'MISSING');
        assert.equal(result.screenshot, null);
        assert.equal(result.cleanupStatus, 'COMPLETE');
        assert.equal(result.modelRequestsUsed, 0);
        assert.equal(result.steps.length, 1);
        assert.equal(result.steps[0].index, 0);
        assert.equal(result.steps[0].type, 'drag');
        assert.equal(result.steps[0].status, 'FAILED');
        assert.equal(result.steps[0].failureKind, 'RUNTIME_TIMEOUT');
        assert(result.steps[0].durationMs > 0);
        assert.equal(result.executionMode, adapter === 'production' ? 'REAL_BROWSER' : 'DETERMINISTIC_TEST');
        assert.deepEqual(stderr.split('\n').filter(line => line.startsWith('DRAG_PROOF:')),
          ['DRAG_PROOF:move', 'DRAG_PROOF:down', 'DRAG_PROOF:page-close', 'DRAG_PROOF:owner-close',
            ...(closeMode === 'closed' ? ['DRAG_PROOF:unexpected-return'] : [])]);
      } finally {
        clearTimeout(watchdog);
        if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await closed; }
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        await rm(artifactDir, { recursive: true, force: true });
      }
    });
  }
}
