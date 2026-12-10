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
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

test('sessionSnapshot is a bounded private command and rejection does not turn it into a public workspace reply',
  { timeout: 20000 }, async () => {
    const server = createServer((_request, response) => {
      response.setHeader('Set-Cookie', 'synthetic-target=private-session-value; Path=/; HttpOnly');
      response.setHeader('Content-Type', 'text/html');
      response.end('<h1>Synthetic workspace</h1><button>Apply</button>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const directory = await mkdtemp(join(tmpdir(), 'hb-session-snapshot-wire-'));
    const env = { ...process.env, HERTZBEAT_BROWSER_ADAPTER: 'deterministic-test',
      HERTZBEAT_BROWSER_ARTIFACT_DIR: directory, HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT: 'screenshot',
      HERTZBEAT_BROWSER_EGRESS_MODE: 'disabled' };
    for (const name of Object.keys(env)) if (name.startsWith('MIDSCENE_MODEL')) delete env[name];
    const child = spawn(process.execPath, [new URL('./flow-worker.mjs', import.meta.url).pathname], {
      env, stdio: ['pipe', 'pipe', 'ignore'],
    });
    child.stdin.on('error', () => {});
    const closed = once(child, 'close');
    const lines = createInterface({ input: child.stdout });
    const iterator = lines[Symbol.asyncIterator]();
    const deadline = Date.now() + 15000;
    const send = async command => {
      const id = randomUUID();
      child.stdin.write(JSON.stringify({ id, deadline, ...command }) + '\n');
      let timer;
      try {
        const line = await Promise.race([iterator.next(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('private command reply deadline exceeded')), 5000);
        })]);
        assert.equal(line.done, false, 'the private worker must reply before closing');
        assert.equal(line.value.includes('private-session-value'), false, 'rejected capture must not export state');
        const reply = JSON.parse(line.value);
        assert.equal(reply.id, id, 'the private reply must retain its exact command identity');
        return reply;
      } finally { clearTimeout(timer); }
    };
    try {
      for (const phase of ['open', 'ready']) {
        const reply = await send({ type: 'execute', request: { protocolVersion: 2, runId: randomUUID(), timeoutMs: 5000,
          task: { id: '1', url, phase, steps: [] } } });
        assert.equal(reply.result.status, 'PASSED');
        assert.equal(reply.result.modelRequestsUsed, 0);
      }
      const wrongDeadline = await send({ type: 'sessionSnapshot', deadline: deadline + 1, readyText: 'Synthetic workspace' });
      assert.equal(wrongDeadline.kind, 'sessionSnapshot');
      assert.match(wrongDeadline.error ?? '', /^[A-Z][A-Z_]+$/);
      assert.equal(Object.hasOwn(wrongDeadline, 'storageState'), false);
      const rejected = await send({ type: 'sessionSnapshot', readyText: 'Synthetic workspace' });
      assert.equal(rejected.kind, 'sessionSnapshot');
      assert.match(rejected.error ?? '', /^[A-Z][A-Z_]+$/);
      assert.equal(Object.hasOwn(rejected, 'storageState'), false, 'ordinary scopes cannot be captured through this command');
      const taken = await send({ type: 'workspace', action: 'take' });
      assert.equal(taken.kind, 'workspace'); assert.equal(taken.error, undefined);
      const publicAttempt = await send({ type: 'workspace', action: 'sessionSnapshot', readyText: 'Synthetic workspace' });
      assert.equal(publicAttempt.kind, 'workspace');
      assert.equal(publicAttempt.error, 'INVALID_WORKSPACE_COMMAND');
      assert.equal(Object.hasOwn(publicAttempt, 'storageState'), false);
      const view = await send({ type: 'workspace', action: 'view' });
      assert.equal(view.kind, 'workspace'); assert.equal(view.error, 'WORKSPACE_REMOTE_UNAVAILABLE');
      assert.equal(Object.hasOwn(view, 'storageState'), false);
    } finally {
      child.stdin.end();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await closed; lines.close();
      server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  });
