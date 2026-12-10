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
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { SemanticRecorder } from './semantic-recorder.mjs';
import { replaySemanticStep } from './semantic-replay.mjs';
import { semanticStep } from './semantic-step.mjs';
import { authenticated } from './auth-session.mjs';

const desktop = { provider: 'neko', sessionId: 'synthetic-auth-session', serverUrl: 'http://127.0.0.1:12345',
  token: 'synthetic-desktop-token', width: 1280, height: 720 };
const readyText = 'Synthetic authenticated workspace';
const publicPage = '<label>Before<input></label><button>Before action</button><a href="/begin">Sign in</a>';
const businessPage = `<h1>${readyText}</h1><label>Title<input></label><button id="apply">Apply</button><output></output>
  <script>document.querySelector('#apply').onclick=()=>{document.querySelector('output').textContent='Business action applied';}</script>`;

// Counters expose descriptor/value reads without sending any authentication material to diagnostics.
function opaquePage(secret, next) {
  return `<label>Opaque field<input id="opaque-input"></label><button id="opaque-button">Opaque action</button>
    <a id="opaque-next" href="${next}">Continue</a><script>
      window.fixtureReads={descriptor:0,value:0};
      const field=document.querySelector('#opaque-input');
      const value=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
      Object.defineProperty(field,'autocomplete',{get(){window.fixtureReads.descriptor++;return '';}});
      Object.defineProperty(field,'value',{get(){window.fixtureReads.value++;return ${JSON.stringify(secret)};},
        set(input){value.set.call(this,input);}});
      Object.defineProperty(document.querySelector('#opaque-button'),'innerText',{
        get(){window.fixtureReads.descriptor++;return ${JSON.stringify(secret)};}});
      if(location.hostname==='localhost')localStorage.setItem('synthetic-profile',${JSON.stringify(secret)});
    </script>`;
}

async function fixture(action) {
  const transactions = new Map();
  const secrets = [];
  const counts = { issued: 0, consumed: 0, rejected: 0, business: 0 };
  let targetOrigin, identityOrigin;
  const identity = createServer((request, response) => {
    const url = new URL(request.url, identityOrigin);
    if (url.pathname === '/unrelated') {
      response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      response.end('<h1>Synthetic foreign document</h1>'); return;
    }
    if (url.pathname !== '/authorize') { response.writeHead(404).end(); return; }
    const state = url.searchParams.get('state');
    const transaction = transactions.get(state);
    if (!transaction || transaction.visited) { response.writeHead(410).end(); return; }
    transaction.visited = true;
    response.setHeader('Set-Cookie', 'synthetic-idp=private-profile; Path=/; SameSite=Lax');
    response.setHeader('Content-Type', 'text/html');
    response.end(opaquePage(transaction.code, `${targetOrigin}/callback?code=${transaction.code}&amp;state=${state}`));
  });
  const target = createServer((request, response) => {
    const url = new URL(request.url, targetOrigin);
    response.setHeader('Content-Type', 'text/html');
    response.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/begin') {
      const state = `synthetic-state-${randomUUID()}`, code = `synthetic-code-${randomUUID()}`;
      secrets.push(state, code);
      transactions.set(state, { code, used: false, visited: false });
      counts.issued++;
      response.writeHead(302, { Location: `${identityOrigin}/authorize?state=${state}` }).end(); return;
    }
    if (url.pathname === '/callback') {
      const transaction = transactions.get(url.searchParams.get('state'));
      if (!transaction || transaction.used || transaction.code !== url.searchParams.get('code')) {
        counts.rejected++; response.writeHead(410).end('Transaction already consumed'); return;
      }
      transaction.used = true; counts.consumed++;
      response.setHeader('Set-Cookie', 'synthetic-target=authenticated; Path=/; HttpOnly; SameSite=Lax');
      response.end(opaquePage(transaction.code, '/workspace')); return;
    }
    if (url.pathname === '/workspace') {
      if (!request.headers.cookie?.includes('synthetic-target=authenticated')) {
        response.end('<form><label>Password<input type="password"></label><button>Sign in</button></form>'); return;
      }
      counts.business++; response.end(businessPage); return;
    }
    if (url.pathname === '/opaque') { response.end(opaquePage('synthetic-unclassified-parameter', '/returned')); return; }
    if (url.pathname === '/auth/login') {
      response.end(publicPage + `<a href="/returned">Open workspace</a><script>
        addEventListener('pageshow',()=>{
          history.replaceState({},'', '/auth/login');
          history.pushState({},'', '/auth/login');
          window.fixtureHistorySynchronized=true;
        });
      </script>`); return;
    }
    if (url.pathname === '/returned') { response.end(businessPage); return; }
    if (url.pathname === '/' && request.headers.cookie?.includes('synthetic-target=authenticated')) {
      counts.business++; response.end(businessPage); return;
    }
    response.end(publicPage);
  });
  await new Promise(resolve => identity.listen(0, 'localhost', resolve));
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  targetOrigin = `http://127.0.0.1:${target.address().port}`;
  identityOrigin = `http://localhost:${identity.address().port}`;
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto(targetOrigin + '/');
    await action({ browser, context, page, targetOrigin, identityOrigin, counts, secrets });
  } finally {
    await browser.close();
    target.closeAllConnections(); identity.closeAllConnections();
    await Promise.all([new Promise(resolve => target.close(resolve)), new Promise(resolve => identity.close(resolve))]);
  }
}

function workspaceFor({ browser, context, page, targetOrigin }, { pending = false, verified = true } = {}) {
  const policy = { pending, verified };
  const flow = { browser, context, page, url: targetOrigin + '/', ready: true, manualOnly: true,
    desktop: { take: async () => desktop, view: () => desktop, release: async () => {}, close: async () => {},
      connected: async () => true },
    originPolicy: { approvalPending: () => policy.pending,
      get capability() { return { status: policy.verified ? 'VERIFIED' : 'UNVERIFIED' }; },
      allows: url => policy.verified && new URL(url).origin === targetOrigin,
      release: async () => {}, close: async () => {} },
  };
  return { workspace: new FlowWorkspace(flow), policy, flow };
}

async function visitForeignDocument(page, identityOrigin) {
  // Exercise a real foreign document, not Chromium's network-error page for an empty 404.
  const response = await page.goto(identityOrigin + '/unrelated');
  assert.equal(response.status(), 200);
  assert.equal(new URL(page.url()).origin, identityOrigin);
  await page.getByRole('heading', { name: 'Synthetic foreign document', exact: true }).waitFor({ state: 'visible' });
}

async function visitOpaqueControls(page) {
  await page.locator('#opaque-input').click();
  await page.keyboard.type('synthetic-transient-input');
  await page.locator('#opaque-button').click();
  return page.evaluate(() => window.fixtureReads);
}

async function authenticate(page, targetOrigin, identityOrigin, { inspect = false } = {}) {
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(url => url.origin === identityOrigin && url.pathname === '/authorize');
  const identityReads = inspect ? await visitOpaqueControls(page) : undefined;
  await page.locator('#opaque-next').click();
  await page.waitForURL(url => url.origin === targetOrigin && url.pathname === '/callback');
  const callbackUrl = page.url();
  const callbackReads = inspect ? await visitOpaqueControls(page) : undefined;
  await page.locator('#opaque-next').click();
  await page.waitForURL(targetOrigin + '/workspace');
  await page.getByText(readyText, { exact: true }).waitFor({ state: 'visible' });
  return { identityReads, callbackReads, callbackUrl };
}

function observeBindings(context) {
  const payloads = [];
  const original = context.newCDPSession.bind(context);
  context.newCDPSession = async page => {
    const session = await original(page);
    session.on('Runtime.bindingCalled', event => payloads.push(event.payload));
    return session;
  };
  return payloads;
}

function assertNoAuthenticationValues(payloads, secrets) {
  for (const secret of [...secrets, 'synthetic-transient-input', 'synthetic-unclassified-parameter']) {
    assert.equal(payloads.some(payload => payload.includes(secret)), false,
      'authentication material must be absent from raw recorder bindings and public metadata');
  }
}

test('the two-origin fixture consumes a fresh one-use transaction and restores only target state', async () => {
  await fixture(async ({ browser, context, page, targetOrigin, identityOrigin, counts }) => {
    const first = await authenticate(page, targetOrigin, identityOrigin, { inspect: true });
    assert.deepEqual(first.identityReads, { descriptor: 0, value: 0 });
    assert.deepEqual(first.callbackReads, { descriptor: 0, value: 0 });
    assert.equal(counts.issued, 1); assert.equal(counts.consumed, 1);
    assert.equal((await fetch(first.callbackUrl)).status, 410);
    assert.equal(counts.rejected, 1);
    const firstState = await context.storageState();
    const targetState = { cookies: firstState.cookies.filter(cookie => cookie.domain === '127.0.0.1'),
      origins: firstState.origins.filter(origin => origin.origin === targetOrigin) };
    const replay = await browser.newContext({ storageState: targetState });
    try {
      const freshPage = await replay.newPage();
      await freshPage.goto(targetOrigin + '/');
      await freshPage.getByText(readyText, { exact: true }).waitFor({ state: 'visible' });
      assert.equal(await freshPage.locator('input[type="password"]').count(), 0);
    } finally { await replay.close(); }
    await context.clearCookies();
    await page.goto(targetOrigin + '/');
    const second = await authenticate(page, targetOrigin, identityOrigin);
    assert.equal(first.callbackUrl === second.callbackUrl, false, 'every human attempt must use fresh transaction parameters');
    assert.equal(counts.issued, 2); assert.equal(counts.consumed, 2);
  });
});

test('manual authentication preserves both business segments and reads no opaque document controls', async () => {
  await fixture(async data => {
    const { page, context, targetOrigin, identityOrigin, secrets } = data;
    const payloads = observeBindings(context);
    const { workspace, flow } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' });
      await workspace.command({ action: 'record' });
      await page.getByLabel('Before', { exact: true }).fill('Before authentication');
      await page.getByRole('button', { name: 'Before action', exact: true }).click();
      const reads = await authenticate(page, targetOrigin, identityOrigin, { inspect: true });
      await page.getByLabel('Title', { exact: true }).fill('After authentication');
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      const progress = await workspace.command({ action: 'frame' });
      const stopped = await workspace.command({ action: 'stop' });
      assertNoAuthenticationValues([...payloads, JSON.stringify(progress), JSON.stringify(stopped)], secrets);
      assert.deepEqual(reads.identityReads, { descriptor: 0, value: 0 });
      assert.deepEqual(reads.callbackReads, { descriptor: 0, value: 0 });
      assert.equal(stopped.error, undefined); assert.equal(stopped.recordingError, undefined);
      assert.deepEqual(stopped.recordingAuthentication, { afterStep: 3, state: 'complete' });
      assert.deepEqual(progress.recordingAuthentication, stopped.recordingAuthentication);
      assert.deepEqual(stopped.steps.map(step => step.type), ['input', 'tap', 'tap', 'input', 'tap']);
      assert.equal(stopped.steps[0].value, 'Before authentication');
      assert.equal(stopped.steps[3].value, 'After authentication');
      assert.equal(stopped.steps.some(step => step.type === 'navigate' || step.navigation !== undefined), false);
      assert.equal(flow.manualOnly, true); assert.equal(flow.page, page); assert.equal(page.context(), context);
      assert.deepEqual(context.pages(), [page]);
      await workspace.command({ action: 'release' });
      await assert.rejects(workspace.execute(async () => assert.fail('manual scope must not execute')), /WORKSPACE_MANUAL_ONLY/);
    } finally { await workspace.close(); }
  });
});

for (const entry of ['query', 'hash', 'foreign']) test(`any ${entry} top-level document is an opaque boundary without parameter-name inference`, async () => {
  await fixture(async data => {
    const { page, context, targetOrigin, identityOrigin } = data;
    const recorder = new SemanticRecorder();
    const payloads = observeBindings(context);
    try {
      await recorder.start(page, { manualOnly: true });
      await page.getByLabel('Before', { exact: true }).fill('Retained prefix');
      const destination = entry === 'foreign' ? identityOrigin + '/unrelated'
        : targetOrigin + '/opaque' + (entry === 'query' ? '?filter=public-looking' : '#section');
      if (entry === 'foreign') await visitForeignDocument(page, identityOrigin);
      else await page.goto(destination);
      if (entry !== 'foreign') {
        const reads = await visitOpaqueControls(page);
        assert.deepEqual(reads, { descriptor: 0, value: 0 });
      }
      const paused = await recorder.snapshot();
      assert.deepEqual(paused.recordingAuthentication, { afterStep: 1, state: 'pending' });
      assert.equal(paused.error, undefined); assert.equal(paused.steps.length, 1);
      await page.goto(targetOrigin + '/returned');
      await page.getByLabel('Title', { exact: true }).fill('Retained suffix');
      const result = await recorder.stop();
      assertNoAuthenticationValues([...payloads, JSON.stringify(result)], []);
      assert.deepEqual(result.recordingAuthentication, { afterStep: 1, state: 'complete' });
      assert.deepEqual(result.steps.map(step => step.type), ['input', 'input']);
      assert.equal(result.steps[1].value, 'Retained suffix');
    } finally { await recorder.cancel(); }
  });
});

test('pending stop freezes opaque capture even after the clean target returns', async () => {
  await fixture(async ({ page, context, targetOrigin }) => {
    await page.goto(targetOrigin + '/opaque?filter=public-looking');
    const recorder = new SemanticRecorder();
    const payloads = observeBindings(context);
    try {
      await recorder.start(page, { manualOnly: true });
      assert.deepEqual(await visitOpaqueControls(page), { descriptor: 0, value: 0 });
      const result = await recorder.stop();
      assert.equal(result.error, undefined);
      assert.deepEqual(result.steps, []);
      assert.deepEqual(result.recordingAuthentication, { afterStep: 0, state: 'pending' });
      assertNoAuthenticationValues([...payloads, JSON.stringify(result)], []);
      await page.goto(targetOrigin + '/returned');
      await page.getByLabel('Title', { exact: true }).fill('Resumed after pending stop');
      const completed = await recorder.stop();
      assert.equal(completed.error, undefined);
      assert.deepEqual(completed, result);
    } finally { await recorder.cancel(); }
  });
});

test('workspace pending frame keeps capture and the held desktop alive until completed stop', async () => {
  await fixture(async data => {
    const { page, targetOrigin } = data;
    const { workspace } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' }); await workspace.command({ action: 'record' });
      await page.getByLabel('Before', { exact: true }).fill('Retained prefix');
      await page.goto(targetOrigin + '/opaque?filter=public-looking');
      let busy;
      for (let attempt = 0; attempt < 20; attempt++) {
        busy = await workspace.command({ action: 'frame' });
        if (busy.recordingError !== 'WORKSPACE_BUSY') break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.equal(busy.error, undefined); assert.equal(busy.recordingError, undefined);
      assert.deepEqual(busy.recordingAuthentication, { afterStep: 1, state: 'pending' });
      assert.equal(busy.steps.length, 1); assert.equal(busy.desktop.sessionId, desktop.sessionId);
      const pending = await workspace.command({ action: 'frame' });
      assert.deepEqual(pending.recordingAuthentication, busy.recordingAuthentication);
      await page.goto(targetOrigin + '/returned');
      await page.getByLabel('Title', { exact: true }).fill('Retained suffix');
      const completed = await workspace.command({ action: 'stop' });
      assert.equal(completed.error, undefined); assert.equal(completed.recordingError, undefined);
      assert.deepEqual(completed.recordingAuthentication, { afterStep: 1, state: 'complete' });
      assert.equal(completed.steps.length, 2); assert.equal(completed.steps[1].value, 'Retained suffix');
    } finally { await workspace.close(); }
  });
});

test('same-document authentication freezes input coalescing across the retained boundary', async () => {
  await fixture(async ({ page, context }) => {
    const payloads = observeBindings(context);
    const recorder = new SemanticRecorder();
    try {
      await recorder.start(page, { manualOnly: true });
      await page.getByLabel('Before', { exact: true }).fill('Retained before');
      await page.evaluate(() => history.pushState({}, '', '?opaque=public-looking'));
      await page.getByLabel('Before', { exact: true }).fill('synthetic-transient-input');
      await page.evaluate(() => history.replaceState({}, '', '/returned'));
      await page.getByLabel('Before', { exact: true }).fill('Retained after');
      const result = await recorder.stop();
      assert.equal(result.error, undefined);
      assert.deepEqual(result.recordingAuthentication, { afterStep: 1, state: 'complete' });
      assert.deepEqual(result.steps.map(step => step.value), ['Retained before', 'Retained after']);
      assertNoAuthenticationValues([...payloads, JSON.stringify(result)], []);
    } finally { await recorder.cancel(); }
  });
});

test('clean return without business actions keeps recording until a real suffix can be reviewed and captured', async () => {
  await fixture(async data => {
    const { page, targetOrigin, identityOrigin } = data;
    const { workspace } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' }); await workspace.command({ action: 'record' });
      await authenticate(page, targetOrigin, identityOrigin);
      let busy;
      for (let attempt = 0; attempt < 20; attempt++) {
        busy = await workspace.command({ action: 'frame' });
        if (busy.recordingError !== 'WORKSPACE_BUSY') break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.equal(busy.error, undefined); assert.equal(busy.recordingError, undefined);
      assert.deepEqual(busy.recordingAuthentication, { afterStep: 1, state: 'complete' });
      assert.equal(busy.steps.length, busy.recordingAuthentication.afterStep);
      await assert.rejects(workspace.workspaceState({ readyText }), /^Error: SESSION_SNAPSHOT_REJECTED$/);
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      const completed = await workspace.command({ action: 'stop' });
      assert.equal(completed.error, undefined); assert.equal(completed.recordingError, undefined);
      assert.equal(completed.steps.length - completed.recordingAuthentication.afterStep, 1);
      const state = await workspace.workspaceState({ readyText });
      assert.equal(state.cookies.some(cookie => cookie.name === 'synthetic-target'), true);
      assert.equal(JSON.stringify(completed).includes('storageState'), false);
    } finally { await workspace.close(); }
  });
});

test('automatic login history after Back cannot create a suffix before a trusted action', async () => {
  await fixture(async data => {
    const { page, context, targetOrigin, identityOrigin } = data;
    await page.goto(targetOrigin + '/auth/login');
    const observer = await context.newCDPSession(page);
    const historyNotifications = [];
    observer.on('Page.navigatedWithinDocument', event => historyNotifications.push(event));
    await observer.send('Page.enable');
    const { workspace } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' }); await workspace.command({ action: 'record' });
      await page.getByLabel('Before', { exact: true }).fill('Retained login prefix');
      await page.getByRole('button', { name: 'Before action', exact: true }).click();
      await visitForeignDocument(page, identityOrigin);
      const prefix = await workspace.command({ action: 'frame' });
      assert.deepEqual(prefix.recordingAuthentication, { afterStep: 2, state: 'pending' });
      historyNotifications.length = 0;
      await page.goBack();
      await page.waitForURL(targetOrigin + '/auth/login');
      await page.waitForFunction(() => window.fixtureHistorySynchronized === true);
      await observer.send('Page.getFrameTree');
      assert.equal(historyNotifications.length, 2, 'the restored SPA must emit real replaceState and pushState notifications');
      let busy;
      for (let attempt = 0; attempt < 20; attempt++) {
        busy = await workspace.command({ action: 'frame' });
        if (busy.recordingError !== 'WORKSPACE_BUSY') break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.equal(busy.error, undefined); assert.equal(busy.recordingError, undefined);
      assert.deepEqual(busy.recordingAuthentication, { afterStep: 2, state: 'complete' });
      assert.deepEqual(busy.steps, prefix.steps, 'automatic route synchronization must not create a suffix');
      await page.getByRole('link', { name: 'Open workspace', exact: true }).click();
      await page.waitForURL(targetOrigin + '/returned');
      const completed = await workspace.command({ action: 'stop' });
      assert.equal(completed.error, undefined); assert.equal(completed.recordingError, undefined);
      assert.deepEqual(completed.recordingAuthentication, { afterStep: 2, state: 'complete' });
      assert.deepEqual(completed.steps.slice(0, 2), prefix.steps);
      assert.equal(completed.steps.length, 3);
      assert.equal(completed.steps[2].type, 'tap');
      assert.equal(completed.steps[2].navigation, '/returned');
    } finally { await workspace.close(); await observer.detach(); }
  });
});

test('an unsupported business action cannot become a usable authentication prefix', async () => {
  await fixture(async ({ page, targetOrigin }) => {
    const recorder = new SemanticRecorder();
    try {
      await recorder.start(page, { manualOnly: true });
      await page.getByLabel('Before', { exact: true }).fill('Invalidated prefix');
      await page.getByLabel('Before', { exact: true }).evaluate(input => { input.readOnly = true; });
      await page.getByLabel('Before', { exact: true }).click();
      await page.goto(targetOrigin + '/opaque?filter=public-looking');
      const result = await recorder.stop();
      assert.equal(result.error, 'WORKSPACE_RECORDING_UNSUPPORTED');
      assert.deepEqual(result.steps, []); assert.equal(result.recordingAuthentication, undefined);
    } finally { await recorder.cancel(); }
  });
});

test('the private authenticated snapshot scopes state and a fresh page replays only the recorded suffix', async () => {
  await fixture(async data => {
    const { browser, context, page, targetOrigin, identityOrigin, counts } = data;
    const { workspace, flow } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' });
      await workspace.command({ action: 'record' });
      await page.getByLabel('Before', { exact: true }).fill('Reviewed prefix');
      await authenticate(page, targetOrigin, identityOrigin);
      await page.getByLabel('Title', { exact: true }).fill('Replayed suffix');
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      const stopped = await workspace.command({ action: 'stop' });
      assert.equal(typeof workspace.workspaceState, 'function', 'session capture must have a distinct private method');
      const state = await workspace.workspaceState({ readyText });
      assert.equal(state.cookies.some(cookie => cookie.name === 'synthetic-target'), true);
      assert.equal(state.cookies.some(cookie => cookie.name === 'synthetic-idp'), false);
      assert.equal(state.origins.some(origin => origin.origin !== targetOrigin), false);
      assert.equal(JSON.stringify(stopped).includes('storageState'), false);
      const view = await workspace.command({ action: 'view' });
      assert.equal(JSON.stringify(view).includes('synthetic-target'), false);
      assert.equal(JSON.stringify(view).includes('storageState'), false);
      await assert.rejects(workspace.command({ action: 'sessionSnapshot', readyText }), /INVALID_WORKSPACE_COMMAND/);
      assert.equal(flow.manualOnly, true);
      const issuedBefore = counts.issued;
      const replay = await browser.newContext({ storageState: state, serviceWorkers: 'block' });
      try {
        const freshPage = await replay.newPage();
        await freshPage.goto(targetOrigin + '/');
        await freshPage.getByText(readyText, { exact: true }).waitFor({ state: 'visible' });
        const suffix = stopped.steps.slice(stopped.recordingAuthentication.afterStep);
        assert.equal(suffix.length, 2);
        for (const step of suffix) await replaySemanticStep(freshPage, step, targetOrigin + '/workspace', 3000);
        assert.equal(await freshPage.getByLabel('Title').inputValue(), 'Replayed suffix');
        assert.equal(await freshPage.locator('output').textContent(), 'Business action applied');
        assert.equal(counts.issued, issuedBefore, 'session replay must not restart authorization');
        await replay.clearCookies();
        await freshPage.reload();
        assert.equal(await authenticated(freshPage, { loginUrl: targetOrigin + '/', readyText }), false);
      } finally { await replay.close(); }
      await workspace.command({ action: 'release' });
      await assert.rejects(workspace.execute(async () => {}), /WORKSPACE_MANUAL_ONLY/);
    } finally { await workspace.close(); }
  });
});

test('a signed-in business route can save its target session and reopen the dashboard', async () => {
  await fixture(async data => {
    const { page, browser, targetOrigin, identityOrigin, counts } = data;
    const { workspace, flow } = workspaceFor(data);
    flow.url = targetOrigin + '/?tab=logs';
    try {
      await page.goto(flow.url);
      await workspace.command({ action: 'take' });
      await authenticate(page, targetOrigin, identityOrigin);
      const destination = targetOrigin + '/workspace?env=prod#/dashboard';
      await page.goto(destination);
      const state = await workspace.workspaceState({ readyText });
      const issued = counts.issued;
      const restored = await browser.newContext({ storageState: state });
      try {
        const dashboard = await restored.newPage();
        await dashboard.goto(destination);
        assert.equal(await authenticated(dashboard, { loginUrl: flow.url, readyText }), true);
        assert.equal(counts.issued, issued);
        assert.equal(state.cookies.some(cookie => cookie.name === 'synthetic-idp'), false);
      } finally { await restored.close(); }
    } finally { await workspace.close(); }
  });
});

for (const failure of ['readyText', 'password', 'otp', 'qr', 'pending', 'unverified', 'foreign', 'query', 'closed', 'released', 'notReady', 'notManual', 'disconnected']) {
  test(`private session snapshot rejects ${failure} without a public storage reply`, async () => {
    await fixture(async data => {
      const { page, targetOrigin, identityOrigin } = data;
      const { workspace, policy } = workspaceFor(data);
      try {
        await workspace.command({ action: 'take' });
        await workspace.command({ action: 'record' });
        await authenticate(page, targetOrigin, identityOrigin);
        await page.getByRole('button', { name: 'Apply', exact: true }).click();
        await workspace.command({ action: 'stop' });
        if (failure === 'password') await page.locator('body').evaluate(body => body.insertAdjacentHTML('beforeend', '<input type="password">'));
        if (failure === 'otp') await page.locator('body').evaluate(body => body.insertAdjacentHTML('beforeend', '<input autocomplete="one-time-code">'));
        if (failure === 'qr') await page.locator('body').evaluate(body => body.insertAdjacentHTML('beforeend', '<p>Scan the QR code to sign in</p>'));
        if (failure === 'pending') policy.pending = true;
        if (failure === 'unverified') policy.verified = false;
        if (failure === 'foreign') await visitForeignDocument(page, identityOrigin);
        if (failure === 'query') await page.evaluate(() => history.replaceState({}, '', '?filter=public-looking'));
        if (failure === 'closed') await page.close();
        if (failure === 'released') await workspace.command({ action: 'release' });
        if (failure === 'notReady') workspace.flow.ready = false;
        if (failure === 'notManual') workspace.flow.manualOnly = false;
        if (failure === 'disconnected') workspace.flow.desktop.connected = async () => false;
        assert.equal(typeof workspace.workspaceState, 'function', 'session capture must have a distinct private method');
        await assert.rejects(workspace.workspaceState({ readyText: failure === 'readyText' ? 'Never visible' : readyText }), error => {
          assert.match(error.message, /^[A-Z][A-Z_]+$/, 'snapshot failure must use a constant diagnostic');
          assert.equal(error.message.includes('storageState'), false);
          return true;
        });
      } finally { await workspace.close(); }
    });
  });
}

for (const navigation of ['query', 'sameAddress']) test(`private snapshot refuses ${navigation} navigation racing storage extraction`, async () => {
  await fixture(async data => {
    const { context, page, targetOrigin, identityOrigin } = data;
    const { workspace } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' });
      await workspace.command({ action: 'record' });
      await authenticate(page, targetOrigin, identityOrigin);
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      await workspace.command({ action: 'stop' });
      const original = context.storageState.bind(context);
      let extracted = false;
      context.storageState = async options => {
        extracted = true;
        const state = await original(options);
        if (navigation === 'sameAddress') await page.reload();
        else await page.goto(targetOrigin + '/opaque?filter=changed-during-capture');
        return state;
      };
      assert.equal(typeof workspace.workspaceState, 'function', 'session capture must have a distinct private method');
      await assert.rejects(workspace.workspaceState({ readyText }), error => /^[A-Z][A-Z_]+$/.test(error.message));
      assert.equal(extracted, true, 'the race must occur after a valid capture admission');
    } finally { await workspace.close(); }
  });
});

for (const change of ['desktop', 'deadline', 'permission', 'input', 'size', 'disconnected']) test(`private snapshot rejects ${change} changes during state extraction`, async () => {
  await fixture(async data => {
    const { context, page, targetOrigin, identityOrigin } = data;
    const { workspace, flow, policy } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' });
      await authenticate(page, targetOrigin, identityOrigin);
      const original = context.storageState.bind(context);
      let extracted = false;
      context.storageState = async options => {
        extracted = true;
        const state = await original(options);
        if (change === 'desktop') flow.desktop = { ...flow.desktop, view: () => ({ ...desktop, sessionId: 'replacement-generation' }) };
        if (change === 'deadline') flow.rootDeadline = Date.now() - 1;
        if (change === 'permission') policy.verified = false;
        if (change === 'disconnected') flow.desktop.connected = async () => false;
        if (change === 'input') await page.getByLabel('Title', { exact: true }).fill('Changed during extraction');
        if (change === 'size') state.cookies.find(cookie => cookie.name === 'synthetic-target').value = 'x'.repeat(262145);
        return state;
      };
      await assert.rejects(workspace.workspaceState({ readyText }), error => /^[A-Z][A-Z_]+$/.test(error.message));
      assert.equal(extracted, true, 'the mutation must occur after a valid capture admission');
    } finally { await workspace.close(); }
  });
});

test('query and fragment URLs remain outside the executable semantic step contract', () => {
  for (const destination of ['/workspace?filter=public-looking', '/callback?code=synthetic', '/workspace#section']) {
    assert.throws(() => semanticStep({ type: 'navigate', target: destination }), /WORKSPACE_RECORDING_UNSUPPORTED/);
    assert.throws(() => semanticStep({ type: 'tap', target: 'Continue',
      locator: { kind: 'role', role: 'link', name: 'Continue' }, navigation: destination }), /WORKSPACE_RECORDING_UNSUPPORTED/);
  }
});

for (const field of ['label', 'testId', 'id', 'value', 'frame']) test(`a parameterized URL in a clean document ${field} never enters recorder bindings`, async () => {
  await fixture(async ({ page, context, targetOrigin }) => {
    const marker = 'synthetic-parameterized-location';
    const value = encodeURIComponent(`https://fixture.invalid/callback?opaque=${marker}`);
    const payloads = observeBindings(context);
    const recorder = new SemanticRecorder();
    try {
      await recorder.start(page, { manualOnly: true });
      if (field === 'value') {
        await page.getByLabel('Before', { exact: true }).click();
        await page.keyboard.type(value);
      } else if (field === 'frame') {
        await page.evaluate(({ value, targetOrigin }) => {
          const frame = document.createElement('iframe'); frame.title = value; frame.src = targetOrigin + '/'; document.body.append(frame);
        }, { value, targetOrigin });
        await page.frameLocator('iframe').getByRole('button', { name: 'Before action', exact: true }).click();
      } else {
        await page.evaluate(({ field, value }) => {
          const surface = document.createElement('main');
          const control = document.createElement(field === 'label' ? 'button' : 'div');
          control.style.cssText = 'display:block;width:120px;height:40px';
          if (field === 'label') control.setAttribute('aria-label', value);
          if (field === 'testId') control.setAttribute('data-testid', value);
          if (field === 'id') control.id = value;
          surface.append(control); document.body.append(surface);
        }, { field, value });
        await page.locator('main > *').click();
      }
      const result = await recorder.stop();
      assert.equal(payloads.some(payload => payload.includes(marker)), false,
        'a parameterized location must be rejected before entering any raw recorder payload');
      assert.equal(JSON.stringify(result).includes(marker), false);
      assert.deepEqual(result.steps, []);
      assert.match(result.error ?? '', /^WORKSPACE_RECORDING_(?:UNSUPPORTED|INCOMPLETE)$/);
    } finally { await recorder.cancel(); }
  });
});

for (const navigation of ['same-document', 'clean-path', 'full-document']) test(`same-origin private interaction creates a value-free recording boundary: ${navigation}`, async () => {
  await fixture(async data => {
    const { page, context, targetOrigin } = data;
    const payloads = observeBindings(context);
    await page.evaluate(() => {
      document.body.innerHTML = '<form><label>Account<input autocomplete="username"></label><label>Password<input type="password"></label><button>Sign in</button></form>';
      window.privateValueReads = 0;
      for (const input of document.querySelectorAll('input')) {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        Object.defineProperty(input, 'value', { get() { window.privateValueReads++; throw new Error('PRIVATE_VALUE_MUST_NOT_BE_READ'); }, set(value) { descriptor.set.call(this, value); } });
      }
    });
    const { workspace } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' });
      await workspace.command({ action: 'record' });
      await page.evaluate(() => document.querySelector('input').dispatchEvent(new Event('input', { bubbles: true })));
      assert.equal((await workspace.command({ action: 'frame' })).recordingAuthentication, undefined);
      await page.getByLabel('Account', { exact: true }).click();
      await page.keyboard.type('synthetic-private-account');
      await page.getByLabel('Password', { exact: true }).click();
      await page.keyboard.type('synthetic-private-password');
      const pending = await workspace.command({ action: 'frame' });
      assert.deepEqual(pending.recordingAuthentication, { afterStep: 0, state: 'pending', actions: ['username', 'password'] });
      assert.equal(await page.evaluate(() => window.privateValueReads), 0);
      // Replace only the synthetic fixture DOM; this is not a claim of real server authentication.
      await page.evaluate(({ html, navigation }) => {
        document.body.innerHTML = html;
        if (navigation === 'clean-path') history.pushState({}, '', '/returned');
      }, { html: businessPage, navigation });
      if (navigation === 'full-document') await page.goto(targetOrigin + '/returned');
      let noActions;
      for (let attempt = 0; attempt < 20; attempt++) {
        noActions = await workspace.command({ action: 'frame' });
        if (noActions.recordingError !== 'WORKSPACE_BUSY') break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.equal(noActions.recordingError, undefined);
      assert.deepEqual(noActions.recordingAuthentication, { afterStep: 0, state: 'complete', actions: ['username', 'password'] });
      assert.equal(noActions.steps.length, 0);
      if (navigation === 'same-document') {
        const emptyStop = await workspace.command({ action: 'stop' });
        assert.equal(emptyStop.recordingError, undefined);
        assert.deepEqual(emptyStop.recordingAuthentication, { afterStep: 0, state: 'complete', actions: ['username', 'password'] });
        assert.deepEqual(emptyStop.steps, []);
        await page.getByLabel('Title', { exact: true }).fill('Not captured after complete stop');
        const stable = await workspace.command({ action: 'stop' });
        assert.deepEqual(stable.steps, []);
        assert.deepEqual(stable.recordingAuthentication, emptyStop.recordingAuthentication);
        assert.equal(stable.desktop.sessionId, desktop.sessionId);
        assertNoAuthenticationValues([...payloads, JSON.stringify(stable)], ['synthetic-private-account', 'synthetic-private-password']);
        return;
      }
      await page.getByLabel('Title', { exact: true }).fill('Synthetic business action');
      const stopped = await workspace.command({ action: 'stop' });
      assert.deepEqual(stopped.recordingAuthentication, { afterStep: 0, state: 'complete', actions: ['username', 'password'] });
      assert.equal(stopped.steps.length, 1);
      assert.equal(stopped.steps[0].value, 'Synthetic business action');
      assert.equal(new URL(page.url()).origin, targetOrigin);
      assertNoAuthenticationValues([...payloads, JSON.stringify(stopped)], ['synthetic-private-account', 'synthetic-private-password']);
    } finally { await workspace.close(); }
  });
});

test('private recording boundary cannot resume while a visible password or OTP remains', async () => {
  await fixture(async data => {
    const { page, context } = data;
    const payloads = observeBindings(context);
    await page.evaluate(() => {
      document.body.innerHTML = '<form><label>Password<input type="password"></label></form><button id="public">Public action</button>';
    });
    const { workspace } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' });
      await workspace.command({ action: 'record' });
      await page.getByLabel('Password', { exact: true }).click();
      await page.keyboard.type('synthetic-private-password');
      await page.getByRole('button', { name: 'Public action', exact: true }).click();
      let pending = await workspace.command({ action: 'frame' });
      assert.deepEqual(pending.recordingAuthentication, { afterStep: 0, state: 'pending', actions: ['password'] });
      assert.equal(pending.steps.length, 0);
      await page.getByLabel('Password', { exact: true }).evaluate(input => { input.type = 'text'; });
      pending = await workspace.command({ action: 'frame' });
      assert.deepEqual(pending.recordingAuthentication, { afterStep: 0, state: 'pending', actions: ['password'] },
        'a remembered private field remains private when password visibility is toggled');
      assert.equal(pending.steps.length, 0);
      await page.evaluate(() => {
        document.querySelector('form').innerHTML = '<label>Verification<input autocomplete="one-time-code"></label>';
      });
      await page.getByRole('button', { name: 'Public action', exact: true }).click();
      pending = await workspace.command({ action: 'frame' });
      assert.deepEqual(pending.recordingAuthentication, { afterStep: 0, state: 'pending', actions: ['password'] });
      assert.equal(pending.steps.length, 0);
      assert.equal(pending.recordingError, undefined);
      for (const markup of [
        '<div id="captcha-challenge">Synthetic challenge</div>',
        '<iframe srcdoc="<button>Frame action</button>"></iframe>',
        `<iframe src="${data.identityOrigin}/unrelated"></iframe>`
      ]) {
        await page.evaluate(markup => { document.body.innerHTML = markup + '<button id="public">Public action</button>'; history.pushState({}, '', '/returned'); }, markup);
        await page.getByRole('button', { name: 'Public action', exact: true }).click();
        pending = await workspace.command({ action: 'frame' });
        assert.deepEqual(pending.recordingAuthentication, { afterStep: 0, state: 'pending', actions: ['password'] });
        assert.equal(pending.steps.length, 0);
        assert.equal(pending.recordingError, undefined);
      }
      const stopped = await workspace.command({ action: 'stop' });
      assert.equal(stopped.recordingError, undefined);
      assert.deepEqual(stopped.recordingAuthentication, { afterStep: 0, state: 'pending', actions: ['password'] });
      await page.evaluate(html => { document.body.innerHTML = html; }, businessPage);
      await page.getByLabel('Title', { exact: true }).fill('Not captured after stop');
      const again = await workspace.command({ action: 'stop' });
      assert.deepEqual(again.steps, stopped.steps);
      assert.deepEqual(again.recordingAuthentication, stopped.recordingAuthentication);
      assert.equal(again.desktop.sessionId, desktop.sessionId);
      assertNoAuthenticationValues([...payloads, JSON.stringify(pending)], ['synthetic-private-password']);
    } finally { await workspace.close(); }
  });
});


test('ordinary recording with an iframe or dialog remains usable without a private interaction', async () => {
  await fixture(async data => {
    const { page, targetOrigin } = data;
    await page.evaluate(origin => {
      document.body.innerHTML = `<iframe id="business-frame" src="${origin}/returned"></iframe><button>Inspect root</button>`;
    }, targetOrigin);
    await page.frameLocator('#business-frame').getByRole('heading', { name: readyText, exact: true }).waitFor();
    const { workspace } = workspaceFor(data);
    try {
      await workspace.command({ action: 'take' });
      await workspace.command({ action: 'record' });
      await page.getByRole('button', { name: 'Inspect root', exact: true }).click();
      await page.evaluate(() => {
        document.querySelector('iframe').remove();
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><button>Confirm business action</button></div>');
      });
      await page.getByRole('button', { name: 'Confirm business action', exact: true }).click();
      const result = await workspace.command({ action: 'stop' });
      assert.equal(result.error, undefined); assert.equal(result.recordingError, undefined);
      assert.equal(result.recordingAuthentication, undefined);
      assert.deepEqual(result.steps.map(step => step.target), ['Inspect root', 'Confirm business action']);
    } finally { await workspace.close(); }
  });
});
