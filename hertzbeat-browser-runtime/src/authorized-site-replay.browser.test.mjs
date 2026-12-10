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
import { assertBrowserState } from './browser-assertion.mjs';
import { browserLaunchOptions } from './browser-launch.mjs';
import { performLogin } from './login.mjs';
import { SemanticRecorder } from './semantic-recorder.mjs';
import { replaySemanticStep } from './semantic-replay.mjs';

const brand = 'Authentication Test';
const imageLabel = 'Fixture logo detail';
const image = '<img width="12" height="12" src="/mark.svg" alt="' + imageLabel + '">';
const brandedLink = '<a href="/">' + image + ' <span>' + brand + '</span></a>';
const root = 'https://application.example.test';
const homeTap = { type: 'tap', target: brand, locator: { kind: 'role', role: 'link', name: brand },
  sourceOrigin: root, navigation: '/', navigationOrigin: root };

test('a recorded captioned image link replays after manual login with its exact destination', async t => {
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  let submissions = 0, homeDocuments = 0;
  const signIn = async () => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== root) return route.abort();
      if (url.pathname === '/mark.svg') return route.fulfill({ contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"></svg>' });
      let body;
      if (url.pathname === '/form') body = '<form method="post" action="/signed-in"><label>Member<input name="member"></label>'
        + '<label>Passphrase<input type="password" name="pass"></label><button>Sign in</button></form>';
      else if (url.pathname === '/signed-in' && request.method() === 'POST') {
        submissions++;
        body = '<h1>Signed in</h1>' + brandedLink + '<a href="/news">' + image + ' <span>' + brand + '</span> news</a>';
      } else if (url.pathname === '/' && request.method() === 'GET') {
        homeDocuments++;
        body = '<h1>Fixture home</h1>';
      } else return route.abort();
      return route.fulfill({ contentType: 'text/html', body });
    });
    const page = await context.newPage();
    await page.goto(root + '/form');
    await performLogin(page, { mode: 'manual', origin: root, username: 'synthetic-member', password: 'synthetic-pass',
      usernameLabel: 'Member', passwordLabel: 'Passphrase', submitLabel: 'Sign in', readyText: 'Signed in' }, 5000);
    assert.equal(await page.getByRole('link', { name: brand, exact: true }).count(), 0);
    assert.equal(await page.getByRole('link', { name: imageLabel + ' ' + brand, exact: true }).count(), 1);
    return page;
  };

  const recording = await signIn();
  const recorder = new SemanticRecorder();
  await recorder.start(recording, { manualOnly: true, originAware: true });
  await recording.locator('a[href="/"]').click();
  await recording.waitForURL(root + '/');
  const stopped = await recorder.stop();
  assert.deepEqual(stopped.steps, [homeTap]);
  assert.equal(JSON.stringify(stopped).includes(imageLabel), false);
  await recording.context().close();

  const replay = await signIn();
  await replaySemanticStep(replay, stopped.steps[0], root + '/form', 1500, { replayProfile: 'authorized-site-v1' });
  await assertBrowserState(replay, { type: 'assertText', target: 'Fixture home' }, new Map(), 1000);
  assert.equal(replay.url(), root + '/');
  assert.equal(submissions, 2);
  assert.equal(homeDocuments, 2);
});

test('captioned image link replay refuses ambiguous, sensitive or misdirected targets before input', async t => {
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  for (const [scenario, body] of Object.entries({
    duplicate: brandedLink + brandedLink,
    conflictingRole: brandedLink + '<a id="shortcut" href="/other" aria-label="' + brand + '">Shortcut</a>',
    changedCaption: brandedLink.replace(brand, brand + ' reports'),
    changedPath: brandedLink.replace('href="/"', 'href="/other"'),
    foreignDestination: brandedLink.replace('href="/"', 'href="https://other.example.test/"'),
    newWindow: brandedLink.replace('<a ', '<a target="_blank" '),
    documentTarget: '<base target="_blank">' + brandedLink,
    download: brandedLink.replace('<a ', '<a download '),
    privateForm: '<form><input type="password">' + brandedLink + '</form>',
  })) {
    const context = await browser.newContext();
    let clicks = 0;
    await context.exposeBinding('countClick', () => { clicks++; });
    await context.addInitScript(() => document.addEventListener('click', () => window.countClick(), true));
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body }));
    const page = await context.newPage();
    await page.goto(root + '/signed-in');
    await assert.rejects(replaySemanticStep(page, homeTap, root + '/form', 400, { replayProfile: 'authorized-site-v1' }),
      error => ['semantic_action_unsupported', 'semantic_action_uncertain', 'semantic_action_timeout'].includes(error.message));
    assert.equal(clicks, 0, scenario);
    await context.close();
  }
});

test('authorized profile replays ordinary same-origin controls and expected navigation', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<label>City<input id="city"></label><label>Enabled<input type="checkbox" id="enabled"></label>'
      + '<label for="choice">Choice</label><select id="choice"><option value="a">A</option><option value="b">B</option></select>'
      + '<button onclick="document.body.dataset.saved=document.querySelector(\'#city\').value">Save</button>'
      + '<a href="/next">Next</a>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(origin);
    const run = step => replaySemanticStep(page, { ...step, sourceOrigin: origin }, origin, 3000,
      { replayProfile: 'authorized-site-v1' });
    await run({ type: 'input', target: 'City', locator: { kind: 'label', name: 'City' }, value: 'Ordinary query' });
    await run({ type: 'check', target: 'Enabled', locator: { kind: 'label', name: 'Enabled' }, checked: true });
    await run({ type: 'select', target: 'Choice', locator: { kind: 'label', name: 'Choice' }, value: 'b' });
    await run({ type: 'tap', target: 'Save', locator: { kind: 'role', role: 'button', name: 'Save' } });
    assert.equal(await page.locator('body').getAttribute('data-saved'), 'Ordinary query');
    assert.equal(await page.getByLabel('Enabled').isChecked(), true);
    assert.equal(await page.getByLabel('Choice').inputValue(), 'b');
    await page.evaluate(() => {
      const frame = document.createElement('iframe'); frame.id = 'editor';
      frame.srcdoc = '<label>Note<input></label>'; document.body.append(frame);
    });
    await page.frameLocator('#editor').getByLabel('Note').waitFor();
    await run({ type: 'input', target: 'Note', locator: { kind: 'label', name: 'Note',
      frames: [{ kind: 'id', name: 'editor' }] }, value: 'Frame query' });
    assert.equal(await page.frameLocator('#editor').getByLabel('Note').inputValue(), 'Frame query');
    await page.evaluate(() => {
      const frame = document.createElement('iframe'); frame.id = 'opaque';
      frame.src = 'data:text/html,<label>Note<input></label>'; document.body.append(frame);
    });
    await page.frameLocator('#opaque').getByLabel('Note').waitFor();
    await assert.rejects(run({ type: 'input', target: 'Note', locator: { kind: 'label', name: 'Note',
      frames: [{ kind: 'id', name: 'opaque' }] }, value: 'Must not send' }), /semantic_action_unsupported/);
    assert.equal(await page.frameLocator('#opaque').getByLabel('Note').inputValue(), '');
    await page.evaluate(() => {
      const frame = document.createElement('iframe'); frame.id = 'sandboxed';
      frame.setAttribute('sandbox', 'allow-scripts'); frame.src = '/sandbox'; document.body.append(frame);
    });
    await page.frameLocator('#sandboxed').getByLabel('City').waitFor();
    await assert.rejects(run({ type: 'input', target: 'City', locator: { kind: 'label', name: 'City',
      frames: [{ kind: 'id', name: 'sandboxed' }] }, value: 'Must not send' }), /semantic_action_unsupported/);
    assert.equal(await page.frameLocator('#sandboxed').getByLabel('City').inputValue(), '');
    await run({ type: 'tap', target: 'Next', locator: { kind: 'role', role: 'link', name: 'Next' }, navigation: '/next' });
    assert.equal(page.url(), `${origin}/next`);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('document.domain relaxation does not authorize cross-subdomain ordinary input', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const context = await browser.newContext();
    await context.route('http://*.example.test/**', async route => {
      const child = new URL(route.request().url()).hostname === 'child.example.test';
      await route.fulfill({ status: 200, contentType: 'text/html', headers: { 'Origin-Agent-Cluster': '?0' },
        body: '<script>document.domain="example.test"</script>' + (child
          ? '<label>Note<input></label>'
          : '<iframe id="child" src="http://child.example.test/"></iframe>') });
    });
    const page = await context.newPage();
    const origin = 'http://parent.example.test';
    await page.goto(origin);
    const input = page.frameLocator('#child').getByLabel('Note');
    await input.waitFor();
    // Prove this fixture actually relaxed SOP instead of passing because frame access stayed blocked.
    assert.equal(await input.evaluate(element => element.ownerDocument.defaultView.top.document.domain), 'example.test');
    assert.equal(await input.evaluate(element => element.ownerDocument.defaultView.origin), 'http://child.example.test');
    await assert.rejects(replaySemanticStep(page, { type: 'input', target: 'Note', value: 'Must not send',
      sourceOrigin: origin, locator: { kind: 'label', name: 'Note', frames: [{ kind: 'id', name: 'child' }] } },
    origin, 3000, { replayProfile: 'authorized-site-v1' }), /semantic_action_unsupported/);
    assert.equal(await input.inputValue(), '');
  } finally { await browser.close(); }
});

test('a recorded form tap can continue on its next page without repeating navigation', async () => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    const origin = 'https://fixture.test';
    const options = { replayProfile: 'authorized-site-v1' };
    let target = '/second';
    let arrivals = 0;
    await page.route(origin + '/**', route => {
      if (new URL(route.request().url()).pathname === '/second') arrivals++;
      return route.fulfill({ contentType: 'text/html', body: route.request().url().endsWith('/first')
        ? `<form method="post" action="${target}"><button>Continue</button></form>` : '<button>Inspect</button>' });
    });
    const tap = name => ({ type: 'tap', target: name, locator: { kind: 'role', role: 'button', name }, sourceOrigin: origin });
    for (target of ['/second', '/second?tab=metrics#/dashboard']) {
      arrivals = 0;
      await page.goto(origin + '/first');
      const previousTapNavigation = await replaySemanticStep(page, tap('Continue'), origin, 2000, options);
      assert.equal(previousTapNavigation, origin + target);
      await replaySemanticStep(page, { type: 'navigate', target, sourceOrigin: origin }, origin, 2000,
        { ...options, previousTapNavigation });
      assert.equal(arrivals, 1);
      await replaySemanticStep(page, tap('Inspect'), origin, 2000, options);
    }
    target = '/second?state=synthetic';
    await page.goto(origin + '/first');
    await assert.rejects(replaySemanticStep(page, tap('Continue'), origin, 2000, options),
      error => error.code === 'SEMANTIC_ACTION_UNCERTAIN' && error.skipEvidence === true);
    assert.equal(page.isClosed(), true);
  } finally { await browser.close(); }
});
