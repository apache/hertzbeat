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
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('production stdio daemon open ready semantic check carries real browser evidence without model', { timeout: 20000 }, async () => {
  let changed = false;
  const server = createServer((request, response) => {
    if (request.url === '/changed') changed = true;
    response.setHeader('content-type', 'text/html');
    response.end('<h1>Ready</h1><button onclick="location.href=\'/changed\'">Apply</button>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const artifactDir = await mkdtemp(join(tmpdir(), 'semantic-daemon-'));
  const env = { ...process.env, HERTZBEAT_BROWSER_ARTIFACT_DIR: artifactDir };
  for (const key of Object.keys(env)) if (key.startsWith('MIDSCENE_')) delete env[key];
  delete env.HERTZBEAT_BROWSER_ADAPTER;
  const child = spawn(process.execPath, [new URL('./flow-worker.mjs', import.meta.url).pathname],
    { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const deadline = Date.now() + 15000;
  async function command(phase, steps = []) {
    const id = randomUUID();
    child.stdin.write(JSON.stringify({ id, type: 'execute', deadline,
      request: { protocolVersion: 2, runId: id, timeoutMs: 5000,
        task: { id: 'semantic-daemon', url, phase, steps } } }) + '\n');
    const line = await lines.next();
    assert.equal(line.done, false, stderr);
    const reply = JSON.parse(line.value);
    assert.equal(reply.kind, 'result', JSON.stringify(reply));
    assert.equal(reply.id, id);
    assert.equal(reply.result.status, 'PASSED', JSON.stringify(reply.result));
    assert.equal(reply.result.modelRequestsUsed, 0);
    if (phase === 'check') assert((await stat(reply.result.screenshot)).size > 0);
    else {
      assert.equal(reply.result.artifactStatus, 'REDACTED');
      assert.equal(reply.result.screenshot, null);
    }
    return reply.result;
  }
  try {
    assert.equal((await command('open')).executionMode, 'REAL_MODEL');
    assert.equal((await command('ready')).executionMode, 'REAL_MODEL');
    const result = await command('check', [
      { type: 'tap', target: 'Apply', locator: { kind: 'role', role: 'button', name: 'Apply' }, navigation: '/changed' },
    ]);
    assert.equal(result.executionMode, 'REAL_BROWSER');
    assert.equal(result.reportStatus, 'NOT_STARTED');
    assert.equal(changed, true);
    child.stdin.write(JSON.stringify({ type: 'close', id: randomUUID() }) + '\n');
    child.stdin.end();
    assert.equal((await closed)[0], 0, stderr);
  } finally {
    if (child.exitCode === null) { child.kill('SIGKILL'); await closed; }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(artifactDir, { recursive: true, force: true });
  }
});
