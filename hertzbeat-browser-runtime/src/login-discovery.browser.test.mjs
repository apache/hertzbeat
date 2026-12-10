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
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { authenticated } from './auth-session.mjs';
import { performLogin, validateLogin } from './login.mjs';

let browser;
before(async () => { browser = await chromium.launch({ headless: true, chromiumSandbox: true }); });
after(async () => { await browser?.close(); });
const login = { origin: 'https://fixture.invalid', mode: 'ai', deferred: true,
  releaseToken: '00000000-0000-4000-8000-000000000001', readyText: 'Synthetic workspace' };
const inputs = '<input id="account" placeholder="Account"><input id="password" type="password" placeholder="Password"><button>Sign in</button>';
function form(fields = inputs) {
  return `<form method="post">${fields}</form><script>document.querySelector('form').onsubmit=event=>{
    event.preventDefault(); if(document.querySelector('#account').value==='synthetic-user' && document.querySelector('#password').value==='synthetic-password') {
      document.body.innerHTML='<h1>Synthetic workspace</h1>'; }};</script>`;
}
async function fixture(html, action, frameHtml) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await context.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html',
      body: route.request().url().endsWith('/frame') ? frameHtml : html }));
    const page = await context.newPage();
    await page.goto('https://fixture.invalid/login');
    await action(page);
  } finally { await context.close(); }
}
function queryFor(page, seen = []) {
  return async (prompt, options) => {
    assert.doesNotMatch(prompt, /synthetic-user|synthetic-password|hidden-token/);
    assert.equal(options.domIncluded, false);
    const candidates = JSON.parse(prompt.split('Candidates:\n')[1]);
    seen.push({ prompt, options });
    return { accountRef: candidates.find(entry => entry.kind === 'account')?.ref,
      passwordRef: candidates.find(entry => entry.kind === 'password')?.ref,
      submitRef: candidates.find(entry => entry.kind === 'submit')?.ref, challenge: 'none' };
  };
}
function releaseFor(page, state) {
  return async request => {
    state.released += 1;
    assert.equal(request.origin, login.origin);
    assert.equal(request.frameOrigin, login.origin);
    assert.equal(await page.locator('input[type=password]').inputValue(), '');
    return { username: 'synthetic-user', password: 'synthetic-password' };
  };
}
test('placeholder candidates reach the model without HTML/hidden fields, before private release', async () => {
  await fixture(form(inputs + '<input type="hidden" value="hidden-token">'), async page => {
    const state = { released: 0 }; const seen = [];
    await performLogin(page, validateLogin(login, page.url()), 2000, {
      query: queryFor(page, seen), release: releaseFor(page, state), beforeRelease: async () => assert.equal(seen.length, 1),
    });
    assert.equal(state.released, 1);
    assert.equal(seen[0].options.screenshotIncluded, false);
    assert.equal(await page.getByText(login.readyText).count(), 1);
  });
});
test('unlabelled inputs request visual assistance but still select actual DOM handles', async () => {
  await fixture(form(inputs.replaceAll(' placeholder="Account"', '').replaceAll(' placeholder="Password"', '')), async page => {
    const seen = [];
    await performLogin(page, login, 2000, { query: queryFor(page, seen), release: releaseFor(page, { released: 0 }) });
    assert.equal(seen[0].options.screenshotIncluded, true);
  });
});
test('SPA login fields may appear after DOMContentLoaded without an early model call or credential release', async () => {
  await fixture('<main id="loading">Loading application</main>', async page => {
    await page.evaluate(html => setTimeout(() => {
      document.body.innerHTML = html;
      document.querySelector('form').onsubmit = event => {
        event.preventDefault(); document.body.innerHTML = '<h1>Synthetic workspace</h1>';
      };
    }, 250), `<form method="post">${inputs}</form>`);
    const state = { released: 0 }; const seen = [];
    await performLogin(page, login, 2000, { query: queryFor(page, seen), release: releaseFor(page, state) });
    assert.equal(state.released, 1); assert.equal(seen.length, 1);
    assert.equal(await page.getByText(login.readyText).count(), 1);
  });
});
test('waiting for SPA login fields remains cancellable and bounded without model calls', async () => {
  await fixture('<main>Loading application</main>', async page => {
    const started = Date.now();
    await assert.rejects(performLogin(page, login, 2000, { cancelled: () => Date.now() - started >= 150,
      query: () => assert.fail('model called'), release: () => assert.fail('credential released') }), /runtime_cancelled/);
    assert(Date.now() - started < 1500);
    if (!page.isClosed()) await page.waitForEvent('close', { timeout: 1000 });
    assert.equal(page.isClosed(), true);
  });
  await fixture('<main>Loading application</main>', async page => {
    await assert.rejects(performLogin(page, login, 200, { query: () => assert.fail('model called'),
      release: () => assert.fail('credential released') }), /login_timeout|login_element_not_found/);
  });
});
test('open shadow roots and same-origin frames are validated and filled by DOM', async () => {
  for (const kind of ['shadow', 'frame']) {
    const html = kind === 'frame' ? '<iframe src="/frame"></iframe>' : `<div id="host"></div><script>
      const root=document.querySelector('#host').attachShadow({mode:'open'});root.innerHTML=${JSON.stringify('<form method="post">' + inputs + '</form>')};
      root.querySelector('form').onsubmit=e=>{e.preventDefault();document.body.innerHTML='<h1>Synthetic workspace</h1>'};</script>`;
    await fixture(html, async page => {
      const body = kind === 'frame' ? page.frameLocator('iframe') : page;
      await body.locator('#password').waitFor();
      await performLogin(page, login, 2000, { query: queryFor(page), release: async request => {
        assert.equal(request.frameOrigin, login.origin); return { username: 'synthetic-user', password: 'synthetic-password' };
      } });
      assert.equal(await body.getByText(login.readyText).count(), 1);
    }, form());
  }
});
test('a stale handle gets one fresh discovery; no credentials are filled before the second validation', async () => {
  await fixture(form(), async page => {
    let calls = 0; const state = { released: 0 }; const query = queryFor(page);
    await performLogin(page, login, 2000, { query: async (...args) => {
      const result = await query(...args);
      if (++calls === 1) await page.locator('#account').evaluate(element => element.replaceWith(element.cloneNode()));
      return result;
    }, release: releaseFor(page, state) });
    assert.equal(calls, 2); assert.equal(state.released, 1);
  });
});
test('challenge and filled-field checks stop before model or credential release', async () => {
  for (const [html, error] of [
    [form(inputs + '<input autocomplete="one-time-code">'), 'login_human_required'],
    [form(inputs + '<label>Enter your MFA Code:<input name="totpmfa"></label>'), 'login_human_required'],
    [form(inputs.replace('id="account"', 'id="account" value="already-filled"')), 'login_fields_not_empty'],
  ]) await fixture(html, async page => {
    await assert.rejects(performLogin(page, login, 2000, { query: () => assert.fail('model called'),
      release: () => assert.fail('credential released') }), new RegExp(error));
  });
});
test('cross-origin navigation after discovery and cancelled execution cannot release credentials', async () => {
  await fixture(form(), async page => {
    const query = queryFor(page);
    await assert.rejects(performLogin(page, login, 2000, { query: async (...args) => {
      const result = await query(...args); await page.goto('https://other.invalid/login'); return result;
    }, release: () => assert.fail('credential released') }), /credential_origin_mismatch/);
  });
  await fixture(form(), async page => {
    await assert.rejects(performLogin(page, login, 2000, { cancelled: () => true, query: queryFor(page),
      release: () => assert.fail('credential released') }), /runtime_cancelled/);
  });
});
test('success timeout is bounded and does not retry submitting credentials', async () => {
  await fixture(form().replace("document.body.innerHTML='<h1>Synthetic workspace</h1>'", 'window.recordSubmit()'), async page => {
    let submissions = 0;
    await page.exposeFunction('recordSubmit', () => { submissions++; });
    const started = Date.now();
    await assert.rejects(performLogin(page, login, 1500, { query: queryFor(page), release: releaseFor(page, { released: 0 }) }), /login_timeout/);
    assert(Date.now() - started < 3000, 'login deadline remains bounded');
    assert.equal(submissions, 1);
    if (!page.isClosed()) await page.waitForEvent('close', { timeout: 1000 });
    assert.equal(page.isClosed(), true);
  });
});

test('GET forms and secret echoes cannot reach a later model screenshot', async () => {
  await fixture(form().replace('method="post"', 'method="get"'), async page => {
    await assert.rejects(performLogin(page, login, 2000, { query: queryFor(page),
      release: () => assert.fail('credential released') }), /login_fields_invalid/);
  });
  await fixture(form().replace('<h1>Synthetic workspace</h1>', '<h1>Synthetic workspace</h1><p>synthetic-user</p>'), async page => {
    await assert.rejects(performLogin(page, login, 2000, { query: queryFor(page),
      release: releaseFor(page, { released: 0 }) }), /login_sensitive_content/);
  });
});

test('detached and form-free SPA buttons use the website handler after trusted fill', async () => {
  for (const wrapped of [true, false]) {
    const fields = '<input id="account" placeholder="Account"><input id="password" type="password" placeholder="Password">';
    const html = `${wrapped ? `<form>${fields}</form>` : fields}<button type="button">Sign in</button><script>
      window.submissions=0;document.querySelector('button').onclick=()=>{
        window.submissions++;if(document.querySelector('#account').value==='synthetic-user'
          && document.querySelector('#password').value==='synthetic-password')
          document.body.innerHTML='<h1>Synthetic workspace</h1>';};</script>`;
    await fixture(html, async page => {
      const state = { released: 0 };
      await performLogin(page, login, 2000, { query: queryFor(page), release: releaseFor(page, state) });
      assert.equal(state.released, 1);
      assert.equal(await page.evaluate(() => window.submissions), 1);
      assert.equal(await page.getByText(login.readyText).count(), 1);
    });
  }
});

test('a stalled discovery adapter cannot outlive login deadline or release credentials after a late response', async () => {
  await fixture(form(), async page => {
    let finishQuery;
    let releases = 0;
    const steps = [];
    const pending = performLogin(page, login, 500, {
      onStep: step => steps.push(step),
      query: () => new Promise(resolve => { finishQuery = resolve; }),
      release: () => { releases++; throw new Error('unexpected_release'); }
    });
    await assert.rejects(pending, /login_timeout/);
    if (!page.isClosed()) await page.waitForEvent('close', { timeout: 1000 });
    assert.equal(page.isClosed(), true);
    assert.equal(typeof finishQuery, 'function');
    finishQuery({ accountRef: 'late', passwordRef: 'late', submitRef: 'late', challenge: 'none' });
    assert.equal(releases, 0);
    assert(steps.some(step => step.type === 'login-selection'));
    assert(steps.some(step => step.failureKind === 'LOGIN_TIMEOUT' && step.evidence.remainingMs === 0));
    assert.doesNotMatch(JSON.stringify(steps), /synthetic-user|synthetic-password/);
  });
});

for (const mode of ['manual', 'ai']) {
  for (const control of ['<button type="button">Go</button>', '<div role="button">Go</div>', '<input type="button" value="Go">']) {
    test(`signed-in banner after scripted ${mode} login using ${control}`, async () => {
      const html = '<label>Account<input id="account"></label><label>Password<input id="password" type="password"></label>' + control;
      await fixture(html, async page => {
        await page.getByRole('button', { name: 'Go' }).evaluate(button => {
          button.onclick = () => { document.body.innerHTML =
            '<p hidden>Synthetic workspace</p><div>Synthetic   workspace <span>×</span></div><span>Synthetic workspace loaded</span>'; };
        });
        const config = { ...login, mode, usernameLabel: 'Account', passwordLabel: 'Password', submitLabel: 'Go' };
        await performLogin(page, validateLogin(config, page.url()), 1500, {
          query: queryFor(page), release: releaseFor(page, { released: 0 })
        });
        assert.equal(await authenticated(page, { loginUrl: login.origin, readyText: login.readyText }), true);
      });
    });
  }
}
