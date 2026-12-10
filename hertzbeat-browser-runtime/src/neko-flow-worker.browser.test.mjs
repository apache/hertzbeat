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
import { createInterface } from 'node:readline';
import { mkdtemp, rm, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';

test('private Neko keepalive requires a connected held session and never extends the original deadline', {
  skip: process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT !== 'neko', timeout: 20000,
}, async () => {
  const server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html'); response.end('<h1>Ready workspace</h1><button>Apply</button>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const directory = await mkdtemp(join(tmpdir(), 'hb-neko-wire-'));
  const child = spawn(process.execPath, [new URL('./flow-worker.mjs', import.meta.url).pathname], {
    env: { ...process.env, HERTZBEAT_BROWSER_ADAPTER: 'deterministic-test', HERTZBEAT_BROWSER_ARTIFACT_DIR: directory,
      HERTZBEAT_BROWSER_WORKSPACE_IDLE_MS: '2000' }, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  const iterator = lines[Symbol.asyncIterator]();
  const deadline = Date.now() + 10000;
  let browser;
  const command = async value => {
    const id = randomUUID(); child.stdin.write(JSON.stringify({ deadline, ...value, id }) + '\n');
    const reply = JSON.parse((await iterator.next()).value);
    assert.equal(reply.id, id); return reply;
  };
  const keepalive = () => command({ type: 'keepalive' });
  const workspace = action => command({ type: 'workspace', action });
  const execute = phase => command({ type: 'execute', request: { protocolVersion: 2, runId: randomUUID(), timeoutMs: 15000,
    task: { id: '1', url, phase, steps: [] } } });
  const connect = async (page, desktop) => {
    await page.evaluate(({ serverUrl, token }) => {
      window.nekoSocket?.close(1000);
      window.nekoSocket = new WebSocket(serverUrl.replace(/^http/, 'ws') + '/api/ws?token=' + encodeURIComponent(token));
    }, desktop);
    const expires = Date.now() + 1500;
    while (true) {
      const identity = await fetch(`${desktop.serverUrl}/api/whoami`, { headers: { Authorization: `Bearer ${desktop.token}` } });
      if ((await identity.json()).state.is_connected) return;
      assert(Date.now() < expires, 'the viewer must connect before its idle lease expires');
      await delay(20);
    }
  };
  try {
    assert.equal((await command({ type: 'keepalive' })).error, 'INVALID_DEADLINE');
    for (const phase of ['open', 'ready']) assert.equal((await execute(phase)).result.status, 'PASSED');
    assert.equal((await keepalive()).error, 'WORKSPACE_KEEPALIVE_REJECTED');
    const desktop = (await workspace('take')).desktop;
    assert.equal((await keepalive()).error, 'WORKSPACE_KEEPALIVE_REJECTED');
    browser = await chromium.launch(browserLaunchOptions());
    const page = await browser.newPage(); await page.goto(url); await connect(page, desktop);
    for (let index = 0; index < 270; index++) {
      const reply = await keepalive();
      assert.equal(reply.kind, 'keepalive'); assert.equal(reply.error, undefined);
      assert(reply.leaseExpiresAt <= deadline);
    }
    assert.equal((await workspace('record')).error, undefined);
    for (let index = 0; index < 270; index++) {
      const reply = await workspace('frame');
      assert.equal(reply.error, undefined); assert.equal(reply.desktop.sessionId, desktop.sessionId);
      assert.deepEqual(reply.steps, []);
    }
    assert.equal((await workspace('stop')).error, undefined);
    assert.equal((await command({ type: 'keepalive', deadline: deadline + 1 })).error, 'INVALID_DEADLINE');
    await workspace('release');
    assert.equal((await keepalive()).error, 'WORKSPACE_KEEPALIVE_REJECTED');
    const retaken = (await workspace('take')).desktop;
    assert.notEqual(retaken.sessionId, desktop.sessionId);
    await connect(page, retaken);
    while (Date.now() < deadline - 500) { assert.equal((await keepalive()).error, undefined); await delay(200); }
    await closed;
    assert(Date.now() <= deadline + 3000, 'connection renewal must not move the original root deadline');
    assert.equal((await fetch(`${retaken.serverUrl}/health`).then(() => true, () => false)), false,
      'timeout closes the workspace-owned Neko server');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await closed; lines.close(); await browser?.close();
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('cancellation owns the dedicated desktop even before Neko becomes ready', {
  skip: process.env.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT !== 'neko', timeout: 10000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-neko-startup-'));
  const marker = join(directory, 'started.json');
  const binary = join(directory, 'delayed-neko.mjs');
  await writeFile(binary, `#!/usr/bin/env node\nimport {writeFileSync} from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)},JSON.stringify({pid:process.pid,configuration:process.argv.at(-1)}));\nsetInterval(()=>{},1000);\n`, { mode: 0o700 });
  const child = spawn(process.execPath, [new URL('./flow-worker.mjs', import.meta.url).pathname], {
    env: { ...process.env, HERTZBEAT_BROWSER_ADAPTER: 'deterministic-test', HERTZBEAT_BROWSER_ARTIFACT_DIR: directory,
      HERTZBEAT_BROWSER_NEKO_BINARY: binary }, stdio: ['pipe', 'ignore', 'ignore'],
  });
  const closed = once(child, 'close');
  let started;
  try {
    const id = randomUUID();
    child.stdin.write(JSON.stringify({ id, type: 'execute', deadline: Date.now() + 15000, request: {
      protocolVersion: 2, runId: id, timeoutMs: 10000, task: { id: '1', url: 'http://127.0.0.1/', phase: 'open', steps: [] },
    } }) + '\n');
    const expires = Date.now() + 5000;
    while (!started) {
      started = await readFile(marker, 'utf8').then(JSON.parse, () => undefined);
      assert(Date.now() < expires, 'the external Neko process must reach its deliberately delayed startup');
      if (!started) await delay(20);
    }
    child.kill('SIGTERM'); await closed;
    assert.equal(child.exitCode, 124);
    assert.throws(() => process.kill(started.pid, 0), { code: 'ESRCH' });
    await assert.rejects(stat(dirname(started.configuration)), { code: 'ENOENT' });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await closed;
    if (started) { try { process.kill(started.pid, 'SIGKILL'); } catch { /* Already reaped by the runtime. */ } }
    await rm(directory, { recursive: true, force: true });
  }
});
