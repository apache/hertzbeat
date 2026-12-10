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
import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserLaunchOptions } from './browser-launch.mjs';
import { performLogin } from './login.mjs';
import { createLoginTrace } from './login-trace.mjs';

const secrets = { account: 'fixture-manual-account', password: 'fixture-manual-password', code: '246810' };
for (const timing of ['initial', 'after-discovery', 'named-mfa']) test(`manual ${timing} challenge stays on the same browser and keeps all human values out of trace and frames`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-human-auth-'));
  const server = createServer(async (request, response) => {
    if (request.method === 'POST') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const submitted = new URLSearchParams(body);
      assert.equal(submitted.get('account'), secrets.account);
      assert.equal(submitted.get('password'), secrets.password);
      assert.equal(submitted.get('code'), secrets.code);
      response.setHeader('Set-Cookie', 'fixture-auth=confirmed; HttpOnly; SameSite=Strict; Path=/');
      response.writeHead(303, { Location: '/workspace' }); response.end(); return;
    }
    response.setHeader('Content-Type', 'text/html');
    response.end(request.url === '/workspace' ? '<h1>Authenticated workspace</h1><button>Inspect</button>'
      : '<form method="post" action="/auth"><label>Account<input name="account" autocomplete="username"></label>'
      + '<label>Password<input name="password" type="password"></label>'
      + (timing === 'initial' ? '<label>Code<input name="code" autocomplete="one-time-code"></label>' : '')
      + (timing === 'named-mfa' ? '<label>Enter your MFA Code:<input id="totpmfa" name="code"></label>' : '')
      + '<button type="submit">Sign in</button></form>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage(); await page.goto(origin + '/login');
    const traceSteps = [];
    const trace = createLoginTrace(page, join(directory, 'proof.png'), step => traceSteps.push(step));
    let handoffs = 0;
    let guard;
    let beforeHumanFiles;
    const result = await performLogin(page, { origin, mode: 'manual', deferred: true, releaseToken: randomUUID(),
      usernameLabel: 'Account', passwordLabel: 'Password', submitLabel: 'Sign in', readyText: 'Authenticated workspace' }, 10000, {
      trace,
      beforeRelease: async () => {
        if (timing === 'after-discovery' && !await page.locator('input[autocomplete="one-time-code"]').count()) await page.locator('form').evaluate(form => {
          const label=document.createElement('label');label.textContent='Code';
          const input=document.createElement('input');input.name='code';input.autocomplete='one-time-code';label.append(input);form.prepend(label);
        });
      },
      release: () => { throw new Error('Stored credentials must not be released'); },
      humanRequired: async config => {
        handoffs++;
        beforeHumanFiles=await readdir(directory);
        const { HumanLogin } = await import('./human-login.mjs');
        const auth = await HumanLogin.open(page, config);
        const view = await auth.command({action:'take'});
        assert.deepEqual(view.authentication.fields.map(field => field.kind).sort(), ['account','code','password']);
        for (const field of view.authentication.fields)
          await auth.command({action:'authInput', target:field.id, value:secrets[field.kind]});
        for (const action of ['record','tap']) await assert.rejects(auth.command({action}), /WORKSPACE_SENSITIVE/);
        const snapshot = await auth.command({action:'frame'});
        assert(snapshot.frame.image.length > 100);
        assert(!Object.values(secrets).some(value => JSON.stringify(view).includes(value)));
        await auth.command({action:'authSubmit'});
        assert.equal((await auth.command({action:'resume'})).authentication.state, 'resumed');
        guard = auth.privacy;
      }
    });
    assert.equal(handoffs, 1);
    assert.equal(result.mode, 'human');
    assert.equal(context.pages()[0], page);
    assert.equal((await context.cookies()).find(cookie => cookie.name === 'fixture-auth').value, 'confirmed');
    assert.equal(await page.getByText('Authenticated workspace', {exact:true}).isVisible(), true);
    await guard.check();
    assert(Object.values(secrets).every(value => !JSON.stringify(traceSteps).includes(value)));
    assert.deepEqual(await readdir(directory), beforeHumanFiles, 'no screenshot can be added after entering the human phase');
    await page.evaluate(value => { document.body.textContent = value; }, secrets.password);
    await assert.rejects(guard.check(), /login_sensitive_content/, 'echoed human values must prevent model resume');
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(directory,{recursive:true,force:true}); }
});
