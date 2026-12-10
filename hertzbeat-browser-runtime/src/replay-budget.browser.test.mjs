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
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('real flow retains failed locator screenshot before the unchanged 30-second outer deadline', { timeout: 60_000 }, async () => {
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<h1>Ready</h1><input id="working"><input type="checkbox" id="checky"><input type="radio" id="cheese">');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const dir = await mkdtemp(join(tmpdir(), 'hb-replay-budget-'));
  const child = spawn(process.execPath, [new URL('./flow-worker.mjs', import.meta.url).pathname], {
    env: { ...process.env, HERTZBEAT_BROWSER_ADAPTER: 'deterministic-test', HERTZBEAT_BROWSER_ARTIFACT_DIR: dir },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const deadline = Date.now() + 60_000;
  let stderr = ''; child.stderr.on('data', chunk => { stderr += chunk; });
  async function command(phase, steps = [], timeoutMs = 5000) {
    const id = randomUUID();
    const outer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    try {
      child.stdin.write(JSON.stringify({ id, type: 'execute', deadline,
        request: { protocolVersion: 2, runId: id, timeoutMs, task: { id: '1', url, phase, steps } } }) + '\n');
      const line = await lines.next();
      assert(!line.done, stderr);
      const reply = JSON.parse(line.value); assert.equal(reply.id, id);
      return reply.result;
    } finally { clearTimeout(outer); }
  }
  try {
    assert.equal((await command('open')).status, 'PASSED');
    assert.equal((await command('ready')).status, 'PASSED');
    const input = { type: 'input', target: 'working', value: 'budget acceptance', locator: { kind: 'id', name: 'working' } };
    const happy = await command('check', [input,
      { type: 'check', target: 'checky', checked: true, locator: { kind: 'id', name: 'checky' } },
      { type: 'check', target: 'cheese', checked: true, locator: { kind: 'id', name: 'cheese' } }]);
    assert.equal(happy.status, 'PASSED'); assert.equal(happy.steps.length, 3); assert.equal(happy.modelRequestsUsed, 0);
    const started = Date.now();
    const failed = await command('check', [{ ...input, target: 'MISSING', locator: { kind: 'id', name: 'MISSING' } }], 30_000);
    const elapsed = Date.now() - started;
    assert.equal(failed.status, 'FAILED', JSON.stringify(failed)); assert.equal(failed.failureKind, 'RUNTIME_TIMEOUT');
    assert.equal(failed.steps[0].failureKind, 'RUNTIME_TIMEOUT');
    assert.equal(failed.artifactStatus, 'COMPLETE'); assert.equal(failed.cleanupStatus, 'COMPLETE');
    assert.equal(failed.modelRequestsUsed, 0); assert(elapsed < 30_000, `elapsed ${elapsed}`);
    const png = await readFile(failed.screenshot);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    console.log(JSON.stringify({ elapsed, pngBytes: png.length, failureKind: failed.failureKind, steps: failed.steps, cleanupStatus: failed.cleanupStatus }));
    await closed;
  } finally {
    if (child.exitCode === null) { child.kill('SIGTERM'); await closed; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
