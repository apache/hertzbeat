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
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute } from './worker.mjs';

const fields = '<label>Account<input id="account"></label><label>Password<input id="password" type="password"></label><button type="button">Sign in</button>';
test('SPA dependencies load across origins and a success toast with a password form is not authentication', async () => {
  const requested = [];
  const foreign = createServer((req, res) => {
    requested.push(req.url);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', req.url === '/icon.svg' ? 'image/svg+xml' : 'application/json');
    res.end(req.url === '/icon.svg' ? '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="green"/></svg>' : '{"metric":42}');
  });
  await new Promise(resolve => foreign.listen(0, '127.0.0.1', resolve));
  const dependency = `http://127.0.0.1:${foreign.address().port}`;
  const local = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(fields + `<script>document.querySelector('button').onclick=async()=>{
      const correct=document.querySelector('#password').value==='synthetic-password';
      if(!correct){document.body.insertAdjacentHTML('beforeend','<p>Workspace</p>');return;}
      await fetch('${dependency}/audit',{method:'POST',body:'synthetic-readiness'});
      const xhr=new XMLHttpRequest();xhr.open('GET','${dependency}/metrics');
      xhr.onload=()=>{const data=JSON.parse(xhr.responseText);document.body.innerHTML='<h1>Workspace</h1><p>Metric '+data.metric+'</p><img id="icon" src="${dependency}/icon.svg">';
        document.querySelector('#icon').onload=()=>document.body.insertAdjacentHTML('beforeend','<p>Dependencies ready</p>');};xhr.send();
    };</script>`);
  });
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${local.address().port}`;
  const artifacts = await mkdtemp(join(tmpdir(), 'hb-resource-compatibility-'));
  const prior = process.env.HERTZBEAT_BROWSER_ADAPTER;
  process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
  try {
    for (const correct of [true, false]) {
      const result = await execute({ protocolVersion: 2, runId: correct ? 'resource-pass' : 'resource-wrong', timeoutMs: correct ? 5000 : 1200,
        task: { id: 'resource-proof', url, login: { origin: url, mode: 'manual', username: 'synthetic-account',
          password: correct ? 'synthetic-password' : 'synthetic-wrong', usernameLabel: 'Account', passwordLabel: 'Password', submitLabel: 'Sign in', readyText: 'Workspace' },
        steps: [{ type: 'wait', target: 'Dependencies ready' }, { type: 'assert', target: 'Metric 42' }] } }, { artifactDir: artifacts });
      assert.equal(result.cleanupStatus, 'COMPLETE');
      assert.doesNotMatch(JSON.stringify(result), /synthetic-password|synthetic-account|synthetic-wrong/);
      if (correct) {
        assert.equal(result.status, 'PASSED', result.failureKind);
        assert.equal(result.artifactStatus, 'COMPLETE');
        assert((await stat(result.screenshot)).size > 0);
        assert(requested.includes('/audit') && requested.includes('/metrics') && requested.includes('/icon.svg'));
      } else {
        assert.equal(result.status, 'FAILED');
        assert.equal(result.failureKind, 'LOGIN_TIMEOUT');
        assert.equal(result.stage, 'LOGIN');
        assert.equal(result.artifactStatus, 'REDACTED', 'Failed authentication must not persist sensitive evidence');
        assert.equal(result.screenshot, null);
        assert(!result.steps.some(step => step.type === 'assert' && step.status === 'PASSED'));
      }
    }
  } finally {
    if (prior === undefined) delete process.env.HERTZBEAT_BROWSER_ADAPTER; else process.env.HERTZBEAT_BROWSER_ADAPTER = prior;
    await Promise.all([new Promise(resolve => local.close(resolve)), new Promise(resolve => foreign.close(resolve))]);
    await rm(artifacts, { recursive: true, force: true });
  }
});
