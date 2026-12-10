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
import { browserLaunchOptions } from './browser-launch.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';

function desktopFixture() {
  let grants = 0, closes = 0;
  const descriptor = { provider: 'neko', sessionId: 'private-test-session', serverUrl: 'http://127.0.0.1:19000',
    token: 'synthetic-session-token', mediaPort: 19001, width: 1280, height: 720 };
  return { take: async () => { grants++; return descriptor; }, view: () => descriptor,
    release: async () => {}, connected: async () => true, close: async () => { closes++; },
    grants: () => grants, closes: () => closes };
}

test('native takeover rejects initial credential forms before granting desktop access', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.setContent('<form><input aria-label="Account"><input type="password"></form>');
    const desktop = desktopFixture();
    const workspace = new FlowWorkspace({ page, ready: true, desktop });
    await assert.rejects(workspace.command({ action: 'take' }), /WORKSPACE_SENSITIVE/);
    assert.equal(desktop.grants(), 0);
    await workspace.close();
  } finally { await browser.close(); }
});

test('native policy preserves ordinary input and selection and removes its listeners on release', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.setContent('<label>Description<input id="description"></label><label>Region<select><option>East</option><option>West</option></select></label>');
    const desktop = desktopFixture();
    const flow = { page, ready: true, desktop };
    const workspace = new FlowWorkspace(flow);
    await workspace.command({ action: 'take' });
    assert.equal(flow.cacheIneligible, true);
    await page.getByLabel('Description').fill('ordinary text');
    await page.getByLabel('Region').selectOption({ label: 'West' });
    assert.equal(await page.getByLabel('Description').inputValue(), 'ordinary text');
    assert.equal(await page.getByLabel('Region').inputValue(), 'West');
    assert.equal(desktop.closes(), 0);
    await workspace.command({ action: 'release' });
    assert.equal(await page.evaluate(() => Object.keys(window).some(key => key.startsWith('__hb_native_'))), false);
    await page.evaluate(() => { document.body.innerHTML = '<input type="password" aria-label="Secret">'; });
    await page.getByLabel('Secret').fill('synthetic-after-release');
    assert.equal(desktop.closes(), 0, 'released policy does not watch later model/authentication work');
    await workspace.execute(async () => {});
    await workspace.close();
  } finally { await browser.close(); }
});

test('a dynamic credential form blocks input, paste, IME and submit handlers and permanently revokes native execution', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.setContent('<label>Description<input></label>');
    const desktop = desktopFixture();
    const flow = { page, ready: true, desktop };
    const workspace = new FlowWorkspace(flow);
    await workspace.command({ action: 'take' });
    const prevented = await page.evaluate(() => {
      window.reachedApplication = 0;
      for (const type of ['beforeinput', 'keydown', 'paste', 'drop', 'input', 'submit']) {
        document.addEventListener(type, () => window.reachedApplication++);
      }
      document.body.innerHTML = '<form><input type="password" id="credential"></form>';
      const field = document.querySelector('input');
      const results = ['beforeinput', 'keydown', 'paste', 'drop'].map(type =>
        field.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })));
      field.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: false, isComposing: true }));
      results.push(document.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      return results;
    });
    assert.deepEqual(prevented, [false, false, false, false, false]);
    assert.equal(await page.evaluate(() => window.reachedApplication), 0);
    await assert.rejects(workspace.command({ action: 'frame' }), /WORKSPACE_SENSITIVE/);
    assert.deepEqual(await workspace.command({ action: 'stop' }), { steps: [], error: 'WORKSPACE_SENSITIVE' });
    assert.equal(desktop.closes(), 1);
    assert.equal(flow.sensitive, true);
    await workspace.command({ action: 'release' });
    await assert.rejects(workspace.execute(async () => {}), /WORKSPACE_SENSITIVE/);
    await workspace.close();
  } finally { await browser.close(); }
});

test('the native policy precedes scripts in a new document and a newly created same-origin iframe', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    for (const child of [false, true]) {
      const context = await browser.newContext();
      const content = '<form><input type="password" id="credential"></form><script>'
        + 'window.reachedApplication=0;document.addEventListener("beforeinput",()=>window.reachedApplication++);'
        + 'window.allowed=document.querySelector("input").dispatchEvent(new Event("beforeinput",{bubbles:true,cancelable:true}));</script>';
      await context.route('http://native-policy.test/**', route => route.fulfill({ contentType: 'text/html', body:
        route.request().url().endsWith('/private') ? content : '<label>Description<input></label>' }));
      const page = await context.newPage();
      await page.goto('http://native-policy.test/safe');
      const desktop = desktopFixture();
      const workspace = new FlowWorkspace({ page, ready: true, desktop });
      await workspace.command({ action: 'take' });
      if (child) {
        await page.evaluate(() => { const frame = document.createElement('iframe'); frame.src = '/private'; document.body.append(frame); });
        await page.frameLocator('iframe').locator('#credential').waitFor();
      } else await page.goto('http://native-policy.test/private');
      const target = child ? page.frames().find(frame => frame !== page.mainFrame()) : page;
      assert.equal(await target.evaluate(() => window.allowed), false);
      assert.equal(await target.evaluate(() => window.reachedApplication), 0);
      await assert.rejects(workspace.command({ action: 'frame' }), /WORKSPACE_SENSITIVE/);
      assert.equal(desktop.closes(), 1);
      await workspace.close();
      await context.close();
    }
  } finally { await browser.close(); }
});

test('existing and dynamic open or closed shadow controls cannot grant native credentials or resume a model', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    for (const mode of ['open', 'closed']) for (const initial of [true, false]) {
      const page = await browser.newPage();
      await page.setContent('<div id="host"></div><label>Description<input></label>');
      const attach = () => page.evaluate(mode => {
        const root = document.querySelector('#host').attachShadow({ mode });
        root.innerHTML = '<input type="password">'; window.syntheticShadow = root; root.querySelector('input').focus();
      }, mode);
      if (initial) await attach();
      const desktop = desktopFixture();
      const workspace = new FlowWorkspace({ page, ready: true, desktop });
      if (initial) {
        await assert.rejects(workspace.command({ action: 'take' }), /WORKSPACE_SENSITIVE/);
        assert.equal(desktop.grants(), 0);
      } else {
        await workspace.command({ action: 'take' }); await attach();
        await page.keyboard.type('synthetic-only');
        assert.equal(await page.evaluate(() => window.syntheticShadow.querySelector('input').value), '');
        await assert.rejects(workspace.command({ action: 'frame' }), /WORKSPACE_SENSITIVE/);
        await workspace.command({ action: 'release' });
        await assert.rejects(workspace.execute(async () => {}), /WORKSPACE_SENSITIVE/);
      }
      await workspace.close();
      assert(desktop.closes() >= 1);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('foreign isolated frames and opaque sandbox frames revoke native control before credentials can load', async () => {
  const { createServer } = await import('node:http');
  let privateRequests = 0;
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/redirect') { response.writeHead(302, { Location: `http://localhost:${server.address().port}/private` }); response.end(); }
    else if (request.url === '/private') { privateRequests++; response.end('<input type="password">'); }
    else response.end('<label>Description<input></label>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ ...browserLaunchOptions(), args: [...(browserLaunchOptions().args ?? []), '--site-per-process'] });
  try {
    for (const kind of ['foreign', 'redirect', 'opaque']) {
      const page = await browser.newPage();
      const url = `http://127.0.0.1:${server.address().port}`;
      await page.goto(url);
      const desktop = desktopFixture();
      const flow = { page, ready: true, desktop };
      const workspace = new FlowWorkspace(flow);
      await workspace.command({ action: 'take' });
      await page.evaluate(({ kind, url }) => {
        const frame = document.createElement('iframe');
        if (kind === 'foreign') frame.src = url.replace('127.0.0.1', 'localhost') + '/private';
        else if (kind === 'redirect') frame.src = url + '/redirect';
        else { frame.setAttribute('sandbox', 'allow-scripts'); frame.srcdoc = '<input type="password">'; }
        document.body.append(frame);
      }, { kind, url });
      await page.waitForTimeout(50);
      assert.equal(flow.sensitive, true);
      assert.equal(desktop.closes(), 1);
      await workspace.command({ action: 'release' });
      await assert.rejects(workspace.execute(async () => {}), /WORKSPACE_SENSITIVE/);
      await workspace.close(); await page.close();
    }
    assert.equal(privateRequests, 0, 'the external document never reached its credential form');
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('native control rejects preexisting extra pages and revokes before popup credentials can be used', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const context = await browser.newContext();
    await context.route('http://native-popup.test/**', route => route.fulfill({ contentType: 'text/html', body:
      route.request().url().endsWith('/private') ? '<input type="password">' : '<button onclick="window.open(\'/private\')">Open</button>' }));
    const page = await context.newPage(); await page.goto('http://native-popup.test/safe');
    const extra = await context.newPage();
    const preexisting = desktopFixture();
    const rejected = new FlowWorkspace({ page, ready: true, desktop: preexisting });
    await assert.rejects(rejected.command({ action: 'take' }), /WORKSPACE_SENSITIVE/);
    assert.equal(preexisting.grants(), 0);
    await rejected.close(); await extra.close();
    const desktop = desktopFixture();
    const flow = { page, ready: true, desktop };
    const workspace = new FlowWorkspace(flow);
    await workspace.command({ action: 'take' });
    await page.getByRole('button', { name: 'Open' }).click();
    await page.waitForTimeout(50);
    assert.equal(flow.sensitive, true);
    assert.equal(desktop.closes(), 1);
    assert.equal(context.pages().length, 1);
    await workspace.command({ action: 'release' });
    await assert.rejects(workspace.execute(async () => {}), /WORKSPACE_SENSITIVE/);
    await workspace.close();
  } finally { await browser.close(); }
});
