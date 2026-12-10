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
import { chromium, errors } from 'playwright';
import { OperatorSession } from './operator-session.mjs';
import { authenticated } from './auth-session.mjs';

test('renewal waits for an HTTP document and discards an image captured across an origin change', async () => {
  const operator = new OperatorSession();
  let url = 'about:blank', nextUrl, captures = 0;
  operator.page = {
    isClosed: () => false,
    url: () => url,
    screenshot: async () => {
      captures++;
      if (nextUrl) url = nextUrl;
      return Buffer.from('picture');
    }
  };
  const frame = () => operator.command({ type: 'frame' });
  assert.deepEqual(await frame(), {});
  assert.equal(captures, 0);
  url = 'https://example.test/sign-in';
  nextUrl = 'https://login.example.test/form';
  assert.deepEqual(await frame(), {});
  const signedInPage = await frame();
  assert.equal(signedInPage.origin, 'https://login.example.test');
  assert.equal(signedInPage.image, Buffer.from('picture').toString('base64'));
});

test('a busy renderer returns a pending operator frame while real capture failures stay explicit', async () => {
  const operator = new OperatorSession();
  let captureError = new errors.TimeoutError('screenshot deadline');
  operator.page = {
    isClosed: () => false,
    url: () => 'https://example.test/signed-in',
    screenshot: async () => { throw captureError; }
  };
  assert.deepEqual(await operator.command({ type: 'frame' }), {});
  captureError = new Error('camera unavailable');
  await assert.rejects(operator.command({ type: 'frame' }), captureError);
});

test('a native renewal uses its verified desktop and stops the separate frame and keyboard channel', async () => {
  const operator = new OperatorSession();
  const descriptor = { provider: 'neko', sessionId: 'fixture-room' };
  operator.page = { isClosed: () => false };
  operator.deadline = Date.now() + 30000;
  operator.desktop = { take: async () => descriptor };
  await assert.rejects(operator.command({ type: 'desktop' }), /OPERATOR_UNAVAILABLE/);
  operator.originPolicy = { capability: { status: 'VERIFIED' } };
  operator.egress = { capability: { status: 'VERIFIED' } };
  assert.deepEqual(await operator.command({ type: 'desktop' }), { desktop: descriptor });
  await assert.rejects(operator.command({ type: 'frame' }), /INVALID_OPERATOR_INPUT/);
  await assert.rejects(operator.command({ type: 'text', text: 'fictional' }), /INVALID_OPERATOR_INPUT/);
  operator.deadline = Date.now() - 1;
  await assert.rejects(operator.command({ type: 'desktop' }), /OPERATOR_UNAVAILABLE/);
});

test('human browser state is reusable, isolated and rejected after server revocation despite a future cookie expiry', async () => {
  let kicked = false;
  const server = createServer((req, res) => {
    if (req.url === '/login' && req.method === 'POST') {
      res.writeHead(303, { 'Set-Cookie': 'synthetic-auth=dummy; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax', Location: '/home' }); res.end(); return;
    }
    const ready = req.url === '/home' && req.headers.cookie?.includes('synthetic-auth=dummy') && !kicked;
    res.setHeader('Content-Type', 'text/html');
    res.end(ready ? '<h1>Synthetic workspace</h1>' : '<form method="POST" action="/login"><input aria-label="Account"><input type="password" aria-label="Password"><button>Sign in</button></form>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const config = { loginUrl: origin + '/home', readyText: 'Synthetic workspace', authOrigins: [] };
  const operator = new OperatorSession(); let browser;
  try {
    await operator.open(config);
    await assert.rejects(operator.command({ type: 'finish' }), /AUTH_SUCCESS_NOT_CONFIRMED/);
    await operator.page.getByLabel('Account').click();
    await operator.command({ type: 'text', text: 'fictional-user' });
    await operator.command({ type: 'key', key: 'Tab' });
    await operator.command({ type: 'text', text: 'fictional-password' });
    await operator.command({ type: 'key', key: 'Tab' });
    await operator.command({ type: 'key', key: 'Enter' });
    await operator.page.getByText('Synthetic workspace', { exact: true }).waitFor();
    const saved = await operator.command({ type: 'finish' });
    assert.equal(saved.storageState.cookies.length, 1);
    const parent = operator.page;
    const popup = await operator.context.newPage(); await popup.goto(config.loginUrl);
    await popup.close();
    const restored = await operator.command({ type: 'frame' });
    assert.equal(operator.page, parent); assert.equal(restored.origin, origin);
    assert.equal((await operator.command({ type: 'finish' })).storageState.cookies.length, 1);

    assert(saved.storageState.cookies[0].expires > Date.now() / 1000);
    browser = await chromium.launch({ headless: true, chromiumSandbox: true });
    const reused = await browser.newContext({ storageState: saved.storageState });
    const page = await reused.newPage(); await page.goto(config.loginUrl);
    assert.equal(await authenticated(page, config), true);
    const isolated = await browser.newContext(); const blank = await isolated.newPage(); await blank.goto(config.loginUrl);
    assert.equal(await authenticated(blank, config), false);
    kicked = true; await page.reload();
    assert.equal(await authenticated(page, config), false);
    await assert.rejects(operator.command({ type: 'eval', script: 'anything' }), /INVALID_OPERATOR_INPUT/);
  } finally { await operator.close(); await browser?.close(); await new Promise(resolve => server.close(resolve)); }
});
