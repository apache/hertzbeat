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
import { browserLaunchOptions } from './browser-launch.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { SemanticRecorder } from './semantic-recorder.mjs';

test('an unreachable public document can retry its own link without recording a login', async t => {
  let available;
  const server = createServer((req, res) => {
    if (req.url.startsWith('/next') && !available) { req.socket.destroy(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(req.url === '/' ? '<a href="/next?tab=metrics#/dashboard">Next page</a>' : '<button>Finish</button>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const arrival = '/next?tab=metrics#/dashboard';
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  for (const recovery of ['same destination', 'different destination', 'stop']) {
    await t.test(recovery, async t => {
      available = false;
      const page = await browser.newPage();
      t.after(() => page.close());
      await page.goto(origin);
      const recorder = new SemanticRecorder();
      await recorder.start(page, { manualOnly: true, originAware: true });
      t.after(() => recorder.cancel());
      const observer = await page.context().newCDPSession(page);
      await observer.send('Page.enable');
      const failedDocument = new Promise(resolve => observer.on('Page.frameNavigated', ({ frame }) => {
        if (!frame.parentId && frame.unreachableUrl) resolve();
      }));
      await Promise.all([failedDocument, page.getByRole('link', { name: 'Next page' }).click()]);
      assert.equal(recorder.progress().recordingAuthentication, undefined);
      if (recovery !== 'stop') {
        available = true;
        await page.goto(origin + (recovery === 'same destination' ? arrival : '/unrelated'));
        await page.getByRole('button', { name: 'Finish' }).click();
      }
      const draft = await recorder.stop();
      assert.equal(draft.recordingAuthentication, undefined);
      if (recovery === 'same destination') {
        assert.equal(draft.error, undefined);
        assert.deepEqual(draft.steps.map(step => [step.type, step.target, step.navigation]), [
          ['tap', 'Next page', arrival], ['tap', 'Finish', undefined],
        ]);
      } else {
        assert.equal(draft.error, 'PAGE_LOAD_FAILED');
        assert.deepEqual(draft.steps, []);
      }
    });
  }
});

test('a manual form submission stays private while its destination is unavailable', async t => {
  let available = false;
  let successfulSubmissions = 0;
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<form action="/login" method="post"><label>Account<input name="username" autocomplete="username"></label>'
        + '<label>Password<input name="password" type="password"></label><button>Sign in</button></form>');
    } else if (!available) {
      req.socket.destroy();
    } else if (req.method === 'POST' && req.url === '/login?return=orders') {
      successfulSubmissions++;
      res.writeHead(303, { Location: '/orders' });
      res.end();
    } else {
      res.setHeader('Content-Type', 'text/html');
      res.end('<h1>Order list</h1>');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  for (const result of ['retry', 'stop', 'different destination', 'private callback', 'changed callback', 'private redirect']) {
    await t.test(result, async t => {
      available = false;
      const page = await browser.newPage();
      t.after(() => page.close());
      await page.goto(origin);
      const callback = '/login?code=synthetic-callback-witness';
      if (result.includes('callback')) {
        await page.locator('form').evaluate((form, path) => { form.action = path; }, callback);
      } else if (result === 'private redirect') {
        await page.locator('form').evaluate(form => { form.action = '/login?return=orders'; });
      }
      const recorder = new SemanticRecorder();
      await recorder.start(page, { manualOnly: true, originAware: true });
      t.after(() => recorder.cancel());
      const observer = await page.context().newCDPSession(page);
      await observer.send('Page.enable');
      const loadFailed = new Promise(resolve => observer.on('Page.frameNavigated', ({ frame }) => {
        if (!frame.parentId && frame.unreachableUrl) resolve(frame.loaderId);
      }));
      await page.getByLabel('Account').fill('synthetic-account-witness');
      await page.getByLabel('Password').fill('synthetic-password-witness');
      const [loaderId] = await Promise.all([loadFailed, page.getByRole('button', { name: 'Sign in' }).click()]);
      const pending = recorder.progress();
      assert.equal(pending.error, undefined);
      assert.equal(pending.recordingAuthentication?.state, 'pending');
      assert.deepEqual(pending.recordingAuthentication.actions, ['username', 'password', 'submit']);
      assert.deepEqual(pending.steps, []);
      assert.doesNotMatch(JSON.stringify(pending), /witness|\/login/);
      assert.equal((await recorder.snapshot()).error, 'WORKSPACE_BUSY');
      if (result.includes('callback')) {
        available = true;
        await page.goto(origin + (result === 'private callback' ? callback : callback + '-changed'));
        if (result === 'private callback') {
          const privatePage = recorder.progress();
          assert.equal(privatePage.recordingAuthentication?.state, 'pending');
          assert.deepEqual(privatePage.steps, []);
          assert.doesNotMatch(JSON.stringify(privatePage), /witness|\/login/);
          await page.goto(origin + '/orders');
          await page.getByRole('heading', { name: 'Order list' }).waitFor();
        }
      }
      if (result === 'retry' || result === 'different destination') {
        available = true;
        await page.goto(origin + (result === 'retry' ? '/login' : '/other'));
        await page.getByRole('heading', { name: 'Order list' }).waitFor();
      }
      if (result === 'private redirect') {
        available = true;
        await Promise.all([
          page.waitForURL(origin + '/orders', { timeout: 5000 }),
          observer.send('Page.reload', { loaderId, ignoreCache: true }).catch(error => {
            // Chromium can finish the redirect before acknowledging the loader-bound retry.
            if (!error.message.includes('Document already navigated')) throw error;
          }),
        ]);
        assert.equal(successfulSubmissions, 1);
        await page.getByRole('heading', { name: 'Order list' }).waitFor();
      }
      const stopped = await recorder.stop();
      if (['retry', 'private callback', 'private redirect'].includes(result)) {
        assert.equal(stopped.error, undefined);
        assert.deepEqual(stopped.recordingAuthentication, { afterStep: 0, state: 'complete', actions: ['username', 'password', 'submit'] });
      } else {
        assert.equal(stopped.error, 'PAGE_LOAD_FAILED');
        assert.equal(stopped.recordingAuthentication, undefined);
      }
      assert.deepEqual(stopped.steps, []);
      assert.doesNotMatch(JSON.stringify(stopped), /witness|\/login/);
    });
  }
});

test('screenshot workspace records delayed controls and multi-page ordinary inputs', async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/next.html'
      ? '<label>Delivery note<input aria-label="Delivery note"></label><button onclick="document.querySelector(\'output\').textContent=\'CONFIRMED\'">Confirm order</button><output></output>'
      : '<section hidden><label>Customer name<input aria-label="Customer name"></label><button>Apply order</button><a href="/next.html">Review order</a></section><script>setTimeout(()=>document.querySelector("section").hidden=false,100)</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const url = `http://127.0.0.1:${server.address().port}/flow.html`;
    await page.goto(url);
    const workspace = new FlowWorkspace({ browser, context, page, url, ready: true, manualOnly: true });
    await workspace.command({ action: 'take' });
    await workspace.command({ action: 'record' });
    await page.getByLabel('Customer name').waitFor({ state: 'visible' });
    const frame = async () => {
      const reply = await workspace.command({ action: 'frame' });
      assert.equal(reply.recordingError, undefined);
      return reply.frame;
    };
    const input = async (label, value) => {
      const f = await frame();
      await workspace.command({ action: 'input', target: f.inputs.find(v => v.label === label).target, frameId: f.id, value });
    };
    const tap = async target => {
      const f = await frame();
      await workspace.command({ action: 'tap', target, frameId: f.id });
    };
    await input('Customer name', 'Synthetic Alice');
    await tap('Apply order');
    await tap('Review order');
    await input('Delivery note', 'Synthetic desk 7');
    await tap('Confirm order');
    await frame();
    assert.equal(await page.locator('output').textContent(), 'CONFIRMED');
    const stopped = await workspace.command({ action: 'stop' });
    assert.equal(stopped.error, undefined);
    assert.deepEqual(stopped.steps.map(s => s.type), ['input', 'tap', 'tap', 'input', 'tap']);
    assert.equal(stopped.steps[2].navigation, '/next.html');
    await workspace.close();
  } finally {
    await browser.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('record and replay the public list page with pagination and hash routing', async () => {
  const { SemanticRecorder } = await import('./semantic-recorder.mjs');
  const { replaySemanticStep } = await import('./semantic-replay.mjs');
  const arrival = '/orders?page=2#/list';
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/' ? `<a href="${arrival}">Next page</a>` : '<label>City<input></label>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const start = `http://127.0.0.1:${server.address().port}/`;
    const page = await browser.newPage();
    await page.goto(start);
    const recorder = new SemanticRecorder();
    await recorder.start(page, { manualOnly: true, originAware: true });
    await page.getByRole('link', { name: 'Next page' }).click();
    await page.getByLabel('City').fill('Paris');
    const draft = await recorder.stop();
    assert.equal(draft.recordingAuthentication, undefined);
    assert.equal(draft.error, undefined);
    assert.equal(draft.steps[0].navigation, arrival);
    assert.equal(draft.steps.at(-1).value, 'Paris');
    await page.goto(start);
    for (const step of draft.steps) {
      await replaySemanticStep(page, step, start, 5000, { replayProfile: 'authorized-site-v1' });
    }
    assert.equal(page.url(), new URL(arrival, start).href);
    assert.equal(await page.getByLabel('City').inputValue(), 'Paris');
    // A fresh recording can also begin on the same public business route.
    const direct = new SemanticRecorder();
    await direct.start(page, { manualOnly: true, originAware: true });
    await page.getByLabel('City').fill('Lyon');
    const created = await direct.stop();
    assert.equal(created.recordingAuthentication, undefined);
    assert.equal(created.error, undefined);
    assert.equal(created.steps.at(-1).value, 'Lyon');
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('records an empty anchor and business routes as ordinary same-origin actions, then replays the exact URL', async () => {
  const { SemanticRecorder } = await import('./semantic-recorder.mjs');
  const { replaySemanticStep } = await import('./semantic-replay.mjs');
  const destination = '/orders?tab=metrics&env=prod#/dashboard';
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/' ? '<a href="#">Top</a> <a href="' + destination + '">Dashboard</a>' : '<label>City<input></label>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const start = 'http://127.0.0.1:' + server.address().port + '/';
    const page = await browser.newPage();
    await page.goto(start);
    const recorder = new SemanticRecorder();
    await recorder.start(page, { manualOnly: true, originAware: true });
    await page.getByRole('link', { name: 'Top' }).click();
    await page.getByRole('link', { name: 'Dashboard' }).click();
    await page.getByLabel('City').fill('Paris');
    const draft = await recorder.stop();
    assert.equal(draft.recordingAuthentication, undefined);
    assert.equal(draft.error, undefined);
    assert.deepEqual(draft.steps.map(step => step.type), ['tap', 'tap', 'input']);
    assert.equal(draft.steps[0].navigation, '/#');
    assert.equal(draft.steps[1].navigation, destination);
    await page.goto(start);
    for (const step of draft.steps) {
      await replaySemanticStep(page, step, start, 5000, { replayProfile: 'authorized-site-v1' });
    }
    assert.equal(page.url(), new URL(destination, start).href);
    assert.equal(await page.getByLabel('City').inputValue(), 'Paris');
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('a callback after an ordinary business route keeps callback data and subsequent input out of the draft', async () => {
  const { SemanticRecorder } = await import('./semantic-recorder.mjs');
  const marker = 'synthetic-privacy-witness';
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url.startsWith('/orders')
      ? '<label>City<input></label><a href="/continue?tab=logs&amp;code=' + marker + '">Continue</a>'
      : '<label>Note<input></label>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + server.address().port + '/orders?tab=metrics&env=prod#/dashboard');
    const recorder = new SemanticRecorder();
    await recorder.start(page, { manualOnly: true, originAware: true });
    await page.getByLabel('City').fill('Paris');
    await page.getByRole('link', { name: 'Continue' }).click();
    await page.getByLabel('Note').fill(marker);
    const draft = await recorder.stop();
    assert.equal(draft.error, undefined);
    assert.equal(draft.recordingAuthentication?.state, 'pending');
    assert.equal(draft.steps[0]?.value, 'Paris');
    assert.ok(!JSON.stringify(draft).includes(marker));
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
