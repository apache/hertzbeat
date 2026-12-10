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
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runRequest } from './worker.mjs';

test('inspection reuses state, auto signs in once when expired, blocks human challenges and never exports state', {timeout:60000}, async () => {
  let submissions = 0; let kicked = false; let challenge = false;
  const server = createServer((req, res) => {
    if (req.url === '/login' && req.method === 'POST') {
      submissions++; kicked = false;
      res.writeHead(303, { 'Set-Cookie': 'synthetic-auth=dummy; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax', Location: '/home' }); res.end(); return;
    }
    const ready = req.headers.cookie?.includes('synthetic-auth=dummy') && !kicked;
    res.setHeader('Content-Type', 'text/html');
    res.end(ready ? '<h1>Synthetic workspace</h1>' : `<form method="POST" action="/login"><input aria-label="Account"><input type="password" aria-label="Password">${challenge ? '<input autocomplete="one-time-code" aria-label="Verification code">' : ''}<button>Sign in</button></form>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const artifactDir = await mkdtemp(join(tmpdir(), 'hb-session-contract-'));
  const before = process.env.HERTZBEAT_BROWSER_ADAPTER;
  process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
  let state;
  const request = () => ({ protocolVersion: 2, runId: crypto.randomUUID(), configRevision: 'synthetic', timeoutMs: 10000,
    task: { id: '1', url: origin + '/home', steps: [{ type: 'assert', target: 'Synthetic workspace' }],
      login: { origin, username: 'fictional-user', password: 'fictional-password', usernameLabel: 'Account', passwordLabel: 'Password', submitLabel: 'Sign in', readyText: 'Synthetic workspace' },
      session: { loginUrl: origin + '/home', readyText: 'Synthetic workspace', releaseToken: 'synthetic-token', storageState: state } } });
  try {
    const first = await runRequest(request(), { artifactDir, saveSession: async value => { state = value; } });
    assert.equal(first.status, 'PASSED', first.failureKind); assert.equal(submissions, 1);
    assert.equal(state.cookies.length, 1); assert.equal(JSON.stringify(first).includes('fictional-password'), false);
    assert.equal(JSON.stringify(first).includes('storageState'), false);
    const reused = await runRequest(request(), { artifactDir });
    assert.equal(reused.status, 'PASSED', reused.failureKind); assert.equal(submissions, 1);
    assert(reused.steps.some(step => step.type === 'session-reuse' && step.status === 'PASSED'));
    kicked = true;
    const relogin = await runRequest(request(), { artifactDir, saveSession: async value => { state = value; } });
    assert.equal(relogin.status, 'PASSED', relogin.failureKind); assert.equal(submissions, 2);
    kicked = true; challenge = true;
    const blocked = await runRequest(request(), { artifactDir });
    assert.equal(blocked.failureKind, 'LOGIN_HUMAN_REQUIRED'); assert.equal(submissions, 2);
    assert.equal(blocked.modelRequestsUsed, 0); assert.equal(blocked.artifactStatus, 'REDACTED'); assert.equal(blocked.screenshot, null);
    assert.equal(blocked.cleanupStatus, 'COMPLETE');
    const manual = request(); delete manual.task.login;
    const required = await runRequest(manual, { artifactDir });
    assert.equal(required.failureKind, 'AUTH_REQUIRED'); assert.equal(required.modelRequestsUsed, 0);
    challenge = false;
    const flow = {};
    const phase = async kind => {
      const value = request();
      value.task.phase = kind;
      if (kind !== 'check') value.task.steps = [];
      if (kind === 'ready' || kind === 'check') delete value.task.login;
      return runRequest(value, {flow, artifactDir, saveSession: async saved => { state = saved; }});
    };
    try {
      assert.equal((await phase('open')).status, 'PASSED');
      assert.equal(submissions, 2);
      assert.equal((await phase('login')).status, 'PASSED');
      assert.equal(submissions, 3);
      assert.equal((await phase('ready')).status, 'PASSED');
      assert.equal((await phase('check')).status, 'PASSED');
      kicked = true;
      await flow.page.reload();
      const expired = await phase('check');
      assert.equal(expired.failureKind, 'AUTH_EXPIRED');
      assert.equal(expired.modelRequestsUsed, 0);
      assert.equal(expired.cleanupStatus, 'COMPLETE');
      assert.equal(submissions, 3);
      assert.equal(flow.browser, undefined);
    } finally { await flow.browser?.close(); }
  } finally {
    if (before === undefined) delete process.env.HERTZBEAT_BROWSER_ADAPTER; else process.env.HERTZBEAT_BROWSER_ADAPTER = before;
    await new Promise(resolve => server.close(resolve)); await rm(artifactDir, { recursive: true });
  }
});
