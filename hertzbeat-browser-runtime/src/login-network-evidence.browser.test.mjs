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
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { guardLoginNetwork } from './login-network.mjs';
import { performLogin } from './login.mjs';

const fields = '<label>Account<input id="account"></label><label>Password<input id="password" type="password"></label><button type="button">Sign in</button>';

test('the private recording exception needs an acknowledged ordinary asset denial', async t => {
  const origin = 'https://app.example.test', asset = 'https://static.example.test/app.js';
  const material = { username: 'fixture-member', password: 'fixture-passphrase' };
  for (const [name, options, expected] of [
    ['plain script', {}, undefined],
    ['ordinary human login', { recording: false }, 'login_network_origin_blocked'],
    ['document', { type: 'Document' }, 'login_network_origin_blocked'],
    ['data request', { type: 'XHR' }, 'login_network_origin_blocked'],
    ['non-read method', { method: 'POST' }, 'login_network_origin_blocked'],
    ['request body', { hasBody: true }, 'login_sensitive_content'],
    ['personalized asset URL', { url: asset + '?account=' + material.username }, 'login_sensitive_content'],
    ['private host', { url: 'https://' + material.username + '.example.test/avatar' }, 'login_sensitive_content'],
    ['authenticated asset', { headers: { Authorization: 'fixture token' } }, 'login_sensitive_content'],
    ['private header value', { headers: { 'X-Member': material.username } }, 'login_sensitive_content'],
    ['missing denial acknowledgement', { failed: true }, 'login_failed'],
  ]) await t.test(name, async () => {
    const denied = Promise.withResolvers(), commands = [];
    const session = Object.assign(new EventEmitter(), {
      send: async command => { if (command !== 'Fetch.enable') { commands.push(command); await denied.promise; } },
      detach: async () => {},
    });
    const context = Object.assign(new EventEmitter(), { newCDPSession: async () => session, route: async () => {}, unroute: async () => {} });
    const guard = await guardLoginNetwork({ context: () => context }, origin);
    try {
      guard.restrictOrigin({ recordingAssets: options.recording !== false });
      guard.protect(material);
      const [paused] = session.listeners('Fetch.requestPaused');
      const handling = paused({ requestId: 'fixture', resourceType: options.type ?? 'Script',
        request: { url: options.url ?? asset, method: options.method ?? 'GET', headers: options.headers ?? {}, hasPostData: options.hasBody } });
      let settled = false;
      const drain = guard.settleBlocks().then(() => { settled = true; });
      await Promise.resolve();
      if (!expected) assert.equal(settled, false);
      if (options.failed) denied.reject(new Error('fixture denial unconfirmed'));
      else denied.resolve();
      await Promise.all([handling, drain]);
      assert.deepEqual(commands, ['Fetch.failRequest']);
      if (expected) assert.throws(() => guard.check(), { message: expected });
      else assert.doesNotThrow(() => guard.check());
    } finally { denied.resolve(); await guard.dispose(); }
  });
});

test('credential-bearing resource URLs remain fatal and redact their origin', async () => {
  const foreignRequests = [];
  const foreign = createServer((request, response) => { foreignRequests.push(request.method); response.end('unexpected'); });
  await new Promise(resolve => foreign.listen(0, '127.0.0.1', resolve));
  const foreignOrigin = `http://127.0.0.1:${foreign.address().port}`;
  const local = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(fields + `<script>document.querySelector('button').onclick=()=>{
      const image=new Image(); image.src='${foreignOrigin}/tile?value=synthetic-password'; document.body.append(image);
    };</script>`);
  });
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${local.address().port}`;
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' }); await page.goto(origin);
    const steps = [];
    await assert.rejects(performLogin(page, { origin, mode: 'manual', username: 'synthetic-account', password: 'synthetic-password',
      usernameLabel: 'Account', passwordLabel: 'Password', submitLabel: 'Sign in', readyText: 'Workspace' }, 3000,
      { onStep: step => steps.push(step) }), /login_sensitive_content/);
    assert.deepEqual(foreignRequests, []);
    const network = steps.map(step => step.evidence.network).filter(Boolean).at(-1);
    assert.equal(network.resourceType, 'image');
    assert.equal(network.outcome, 'BLOCKED_LOGIN');
    assert.equal(network.origin, undefined);
    assert.equal(network.navigation, false);
    assert.equal(typeof network.firstBlockedAt, 'number');
    assert.match(network.phase, /^login-/);
    assert.doesNotMatch(JSON.stringify(steps), /synthetic-password|synthetic-account|\/tile/);
  } finally {
    await browser.close();
    await Promise.all([new Promise(resolve => local.close(resolve)), new Promise(resolve => foreign.close(resolve))]);
  }
});

test('DOM replacement after account input is a stale password control, not an origin mismatch', async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({contentType:'text/html',body:fields + `<script>
      document.querySelector('#account').oninput=()=>{const old=document.querySelector('#password');old.replaceWith(old.cloneNode())};
      </script>`}));
    await page.goto('https://fixture.invalid/');
    const steps=[];
    await assert.rejects(performLogin(page,{origin:'https://fixture.invalid',mode:'manual',username:'synthetic-account',password:'synthetic-password',
      usernameLabel:'Account',passwordLabel:'Password',submitLabel:'Sign in',readyText:'Workspace'},3000,{onStep:step=>steps.push(step)}),/login_discovery_stale/);
    assert.equal(steps.find(step=>step.status==='FAILED').type,'login-password-fill');
    assert.doesNotMatch(JSON.stringify(steps), /synthetic-password|synthetic-account/);
  } finally {await browser.close();}
});


test('origin metadata suppresses credential hostnames and userinfo and retains the first fatal event', async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  try {
    for (const url of ['https://synthetic-password.invalid/path?token=opaque#fragment',
      'https://user:synthetic-password@foreign.invalid/path', 'https://foreign.invalid:8443/path?token=opaque#fragment']) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      try {
        const page = await context.newPage();
        const records = [];
        const guard = await guardLoginNetwork(page, 'https://fixture.invalid', event => records.push(event));
        guard.protect({ username: 'synthetic-account', password: 'synthetic-password' });
        await page.goto(url).catch(() => {});
        await page.goto('https://second.invalid/').catch(() => {});
        assert.equal(records.length, 1);
        assert.equal(records[0].origin, url.includes('synthetic-password') ? undefined : 'https://foreign.invalid:8443');
        assert.equal(records[0].navigation, true);
        assert.equal(records[0].outcome, 'BLOCKED_LOGIN');
        assert.throws(() => guard.check());
        assert.doesNotMatch(JSON.stringify(records), /synthetic-password|synthetic-account|opaque|fragment|path|second/);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
});
