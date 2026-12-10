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
import { chromium } from 'playwright';
import { performLogin, validateLogin } from './login.mjs';

const synthetic = { origin: 'https://fixture.invalid', username: 'synthetic-user', password: 'synthetic-password',
  usernameLabel: 'Account', passwordLabel: 'Password', submitLabel: 'Sign in', readyText: 'Synthetic workspace' };
const document = `<form method="post"><label>Account<input id="account"></label><label>Password<input id="password" type="password"></label>
<button type="submit">Sign in</button></form><script>document.querySelector('form').addEventListener('submit', event => {
event.preventDefault(); if(document.querySelector('#account').value==='synthetic-user' && document.querySelector('#password').value==='synthetic-password') {
document.body.replaceChildren(Object.assign(document.createElement('h1'), {textContent:'Synthetic workspace'})); }
});</script>`;

test('trusted DOM login uses synthetic values, removes fields, and never makes a network request', async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    let documents = 0;
    await context.route('**/*', route => {
      assert.equal(route.request().url(), 'https://fixture.invalid/login');
      documents += 1;
      return route.fulfill({ status: 200, contentType: 'text/html', body: document });
    });
    const page = await context.newPage();
    await page.goto('https://fixture.invalid/login');
    await performLogin(page, validateLogin(synthetic, page.url()), 2000);
    assert.equal(await page.getByText(synthetic.readyText, { exact: true }).count(), 1);
    assert.equal(await page.locator('input').count(), 0);
    assert.equal(documents, 1);
    assert.equal((await page.screenshot()).length > 0, true);
    await context.close();
  } finally { await browser.close(); }
});


test('manual login accepts a unique icon-decorated submit label and rejects ambiguous or different actions', async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    const page = await browser.newPage();
    const label = 'Sign in (SSO)';
    const fields = '<label>Account<input></label><label>Password<input type="password"></label>';
    const decorated = '<button type="submit"><i></i> Sign in (SSO)</button>';
    let buttons;
    await page.route('https://fixture.invalid/login', route => route.fulfill({ contentType: 'text/html',
      body: `<style>i::before { content: '\\f090' }</style><form method="post">${fields}${buttons}</form>
        <script>document.querySelector('form').onsubmit = event => {
          event.preventDefault(); document.body.textContent = 'Synthetic workspace';
        }</script>` }));
    for (const [controls, expected] of [[decorated, true], [decorated + decorated, false],
      [decorated.replace(label, 'Sign in (SSO) as administrator'), false], [decorated.replace(label, 'Sign in SSO'), false]]) {
      buttons = controls;
      await page.goto('https://fixture.invalid/login');
      let released = 0;
      const login = { ...synthetic, submitLabel: label, deferred: true };
      const attempt = performLogin(page, login, 3000, { release: async () => { released++; return synthetic; } });
      if (expected) assert.equal((await attempt).submitted, true);
      else await assert.rejects(attempt, /login_fields_invalid/);
      assert.equal(released, expected ? 1 : 0);
    }
  } finally { await browser.close(); }
});


for (const scenario of ['success', 'wrong-password', 'captcha-before', 'captcha-after']) {
  test(`unattended synthetic login ${scenario} never retries submission or opens human handoff`, async () => {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
    let releases = 0, submissions = 0, humanCalls = 0;
    try {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      let documents = 0;
      const fields = '<label>Account<input id="account"></label><label>Password<input id="password" type="password"></label><button type="submit">Sign in</button>';
      const captcha = '<input autocomplete="one-time-code" aria-label="Verification code">';
      const html = `<form method="post">${fields}${scenario === 'captcha-before' ? captcha : ''}</form><script>
        document.querySelector('form').onsubmit = event => {
          event.preventDefault(); window.submitted();
          ${scenario === 'captcha-after' ? `document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(captcha)});` : ''}
          if (${JSON.stringify(scenario)} === 'success' && document.querySelector('#account').value === 'synthetic-user'
            && document.querySelector('#password').value === 'synthetic-password') document.body.innerHTML = '<h1>Synthetic workspace</h1>';
        };</script>`;
      await context.route('**/*', route => {
        assert.equal(route.request().url(), 'https://fixture.invalid/login'); documents++;
        return route.fulfill({ status: 200, contentType: 'text/html', body: html });
      });
      const page = await context.newPage();
      await page.exposeFunction('submitted', () => { submissions++; });
      await page.goto('https://fixture.invalid/login');
      const login = validateLogin({ origin: synthetic.origin, mode: 'manual', deferred: true,
        releaseToken: '00000000-0000-4000-8000-000000000001', usernameLabel: synthetic.usernameLabel,
        passwordLabel: synthetic.passwordLabel, submitLabel: synthetic.submitLabel, readyText: synthetic.readyText }, page.url());
      const start = Date.now();
      const attempt = performLogin(page, login, scenario === 'wrong-password' ? 700 : 3000, {
        executionMode: 'UNATTENDED',
        release: async () => { releases++; return { username: synthetic.username,
          password: scenario === 'wrong-password' ? 'synthetic-wrong' : synthetic.password }; },
        humanRequired: async () => { humanCalls++; throw new Error('UNEXPECTED_HUMAN_HANDOFF'); },
      });
      if (scenario === 'success') {
        assert.equal((await attempt).submitted, true);
        assert.equal(await page.getByText(synthetic.readyText, { exact: true }).count(), 1);
        assert.equal(await page.locator('input').count(), 0);
      } else {
        await assert.rejects(attempt, scenario === 'wrong-password' ? /login_timeout/ : /login_human_required/);
        assert(Date.now() - start < 2200);
      }
      assert.equal(humanCalls, 0);
      assert.equal(releases, scenario === 'captcha-before' ? 0 : 1);
      assert.equal(submissions, scenario === 'captcha-before' ? 0 : 1);
      assert.equal(documents, 1);
      await context.close();
    } finally { await browser.close(); }
  });
}
