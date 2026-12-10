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
import { performLogin } from './login.mjs';

test('real browser clicks preserve POST and block secret URLs, foreign navigation and redirect hops', async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  let html;
  let received = [];
  let origin;
  const server = createServer(async (request, response) => {
    if (request.url === '/login') { response.setHeader('Content-Type', 'text/html'); response.end(html); return; }
    if (request.url === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    received.push({ path: request.url, method: request.method });
    if (request.url === '/redirect') {
      response.writeHead(307, { Location: origin.replace('127.0.0.1', 'localhost') + '/outside' });
      response.end(); return;
    }
    if (request.url === '/redirect-secret') {
      response.writeHead(302, { Location: '/workspace?password=synthetic-password' });
      response.end(); return;
    }
    if (request.url === '/auth') {
      let body = '';
      for await (const chunk of request) body += chunk;
      assert.equal(request.method, 'POST');
      assert(body.includes('synthetic-password'));
    }
    response.setHeader('Content-Type', 'text/html');
    response.end('<h1>Synthetic workspace</h1>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const fields = '<label>Account<input name="username"></label><label>Password<input name="password" type="password"></label>';
  const login = { origin, mode: 'manual', username: 'synthetic-user', password: 'synthetic-password',
    usernameLabel: 'Account', passwordLabel: 'Password', submitLabel: 'Sign in', readyText: 'Synthetic workspace' };
  const jsPage = (action, form = true) => `${form ? `<form>${fields}</form>` : fields}<button type="button">Sign in</button>
    <script>document.querySelector('button').onclick=async()=>{const password=document.querySelector('[name=password]').value;
      ${action}};</script>`;
  const cases = [
    ['detached', jsPage("await fetch('/auth',{method:'POST',body:password});document.body.innerHTML='<h1>Synthetic workspace</h1>'"), null, ['/auth']],
    ['form-free', jsPage("await fetch('/auth',{method:'POST',body:password});document.body.innerHTML='<h1>Synthetic workspace</h1>'", false), null, ['/auth']],
    ['native POST', `<form method="post" action="/auth">${fields}<button>Sign in</button></form>`, null, ['/auth']],
    ['native GET', `<form action="/auth">${fields}<button>Sign in</button></form>`, /login_fields_invalid/, []],
    ['JavaScript GET', jsPage("location.href='/workspace?password='+encodeURIComponent(password)"), /login_sensitive_content/, []],
    ['foreign redirect', `<form method="post" action="/redirect">${fields}<button>Sign in</button></form>`, /login_network_origin_blocked/, ['/redirect']],
    ['secret redirect', `<form method="post" action="/redirect-secret">${fields}<button>Sign in</button></form>`, /login_sensitive_content/, ['/redirect-secret']],
    ['encoded secret path', jsPage("await fetch('/'+encodeURIComponent(encodeURIComponent(password)))"), /login_sensitive_content/, []],
    ['popup', jsPage("window.open('/outside','_blank')"), /login_fields_invalid/, []],
  ];
  try {
    for (const [name, markup, error, paths] of cases) {
      html = markup; received = [];
      const context = await browser.newContext({ serviceWorkers: 'block' });
      try {
        const page = await context.newPage();
        await page.goto(origin + '/login');
        if (error) await assert.rejects(performLogin(page, login, 2500), error, name);
        else await performLogin(page, login, 2500);
        assert.deepEqual(received.map(entry => entry.path), paths, name);
      } finally { await context.close(); }
    }
    html = jsPage("setTimeout(()=>fetch('/workspace?password='+password),400)");
    received = [];
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const page = await context.newPage();
      await page.goto(origin + '/login');
      const closed = page.waitForEvent('close', { timeout: 2000 });
      let submitted = false;
      await assert.rejects(performLogin(page, login, 2000, {
        onStep: step => { if (step.type === 'login-success-check') submitted = true; },
        cancelled: () => submitted
      }), /runtime_cancelled/);
      await closed;
      assert.equal(page.isClosed(), true);
      assert.deepEqual(received, [], 'cancelled login must close the page before a delayed request can run');
    } finally { await context.close(); }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
