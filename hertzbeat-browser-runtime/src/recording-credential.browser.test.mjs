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
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';
import { FlowWorkspace } from './flow-workspace.mjs';
import { recordingPagePrivacy } from './recording-credential-privacy.mjs';
import { WorkspaceInteraction } from './workspace-interaction.mjs';

const origin = 'https://login.example.test';
const material = { username: 'fixture-account-41', password: 'fixture-password-73' };
const form = `<form method="post" action="/session"><label>Member<input id="member" name="member"></label>
  <label>Passphrase<input type="password" name="pass"></label><label>Verification code<input autocomplete="one-time-code"></label>
  <button>Sign in</button></form>`;
const manual = { loginMode: 'manual', usernameLabel: 'Member', passwordLabel: 'Passphrase', submitLabel: 'Sign in' };
const failure = message => ({ message });

async function fixture(t, html = form, mode = manual, localOrigin) {
  const site = localOrigin ?? origin;
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const requests = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    requests.push({ own: url.origin === site, post: route.request().method() === 'POST' });
    if (url.origin === localOrigin) return route.continue();
    return route.fulfill({ contentType: 'text/html', body: url.pathname === '/session'
      ? '<h1>Workspace</h1><button>Save report</button>' : html });
  });
  const page = await context.newPage();
  await page.goto(site + '/login');
  const generation = randomUUID(), fingerprint = 'a'.repeat(64), deadline = Date.now() + 120000;
  const capability = { status: 'VERIFIED', generation, networkPolicyFingerprint: fingerprint };
  // Only the policy/egress acknowledgements are fixtures. Chromium, document input, leases and recorder are real.
  const flow = { browser, context, page, ready: true, url: page.url(), manualOnly: true, workspaceTransport: 'screenshot',
    rootDeadline: deadline, workspaceDeadline: deadline,
    originPolicy: { executionMode: 'INTERACTIVE', capability: { ...capability, mode: 'managed-target-v1' },
      waiting: false, allows: url => new URL(url).origin === site, approvalPending: () => false, close() {}, release() {} },
    egress: { capability, targetAuthority: { protocol: 'managed-target-v1', generation: randomUUID(), revision: '1' }, close() {} } };
  const workspace = new FlowWorkspace(flow);
  t.after(() => workspace.close());
  const action = (action, more = {}) => workspace.command({ id: randomUUID(), action, ...more });
  await action('take');
  const idle = await action('view');
  assert.equal(idle.frame.credentialFillSupported, undefined);
  await action('record', { originAware: true });
  const { frame } = await action('view');
  const command = { id: randomUUID(), type: 'recordingFill', deadline, origin: localOrigin ?? origin + ':443', ...mode, frameId: frame.id, leaseId: frame.leaseId };
  let releases = 0, sequence = 0;
  const fill = (args = command, release = async () => material) => workspace.fillRecordingCredential(args, async origins => {
    releases++;
    assert.deepEqual(origins, { origin: site, frameOrigin: site });
    return release();
  });
  const interact = async (input, surface) => {
    const view = surface ?? (await action('view')).frame;
    return action('interact', { frameId: view.id, interaction: { ...input, leaseId: view.leaseId, sequence: ++sequence } });
  };
  const click = async label => {
    const view = (await action('view')).frame;
    const box = await page.getByRole('button', { name: label, exact: true }).boundingBox();
    const at = { x: box.x + 3, y: box.y + box.height / 2 };
    await interact({ type: 'pointerDown', ...at }, view);
    await interact({ type: 'pointerUp', ...at }, view);
  };
  return { workspace, page, flow, action, frame, fill, command, requests, releases: () => releases, click, interact };
}

test('a verified fill records private actions, leaves the form for a human, and resumes public capture', async t => {
  const f = await fixture(t);
  assert.equal(f.frame.credentialFillSupported, true);
  assert.equal(await f.fill(), undefined);
  assert.equal(f.releases(), 1);
  assert.equal(f.requests.filter(r => r.post).length, 0);
  assert.equal(await f.page.getByLabel('Member').evaluate((el, value) => el.value === value, material.username), true);
  assert.equal(await f.page.getByLabel('Passphrase').evaluate((el, value) => el.value === value, material.password), true);
  const pending = await f.action('frame');
  assert.deepEqual(pending.steps, []);
  assert.deepEqual(pending.recordingAuthentication.actions, ['username', 'password']);
  assert.ok(pending.frame.image);
  const code = await f.page.getByLabel('Verification code').boundingBox();
  await f.interact({ type: 'pointerDown', x: code.x + 2, y: code.y + 2 });
  await f.interact({ type: 'pointerUp', x: code.x + 2, y: code.y + 2 });
  await f.interact({ type: 'text', text: '007342' });
  await f.click('Sign in');
  await f.page.waitForURL(origin + '/session');
  await f.click('Save report');
  const stopped = await f.action('stop');
  assert.deepEqual(stopped.recordingAuthentication, { state: 'complete', afterStep: 0,
    actions: ['username', 'password', 'verification', 'submit'] });
  assert.deepEqual(stopped.steps.map(step => step.target), ['Save report']);
  assert.ok(!Object.values(material).some(value => JSON.stringify(stopped).includes(value)));
  assert.equal(f.requests.filter(r => r.post).length, 1);
});

test('structural discovery accepts an unambiguous script button without pressing it or blurring a field', async t => {
  const f = await fixture(t, `<label>Member<input id="user"></label><label>Password<input type="password"></label>
    <input type="button" value="Sign in" onclick="window.clicked=true"><script>
    window.blurs=0;document.addEventListener('blur',()=>window.blurs++,true)</script>`, { loginMode: 'ai' });
  await f.fill();
  assert.deepEqual(await f.page.evaluate(() => [Boolean(window.clicked), window.blurs]), [false, 0]);
  await f.click('Sign in');
  assert.deepEqual((await f.action('frame')).recordingAuthentication.actions, ['username', 'password', 'buttonClick']);
});

test('Enter in a separate search form does not mark the guided sign-in as submitted', async t => {
  const f = await fixture(t, form + '<form onsubmit="event.preventDefault()"><label>Search help<input type="search"></label></form>');
  await f.fill();
  await f.page.getByRole('searchbox', { name: 'Search help' }).focus();
  await f.interact({ type: 'key', key: 'Enter' });
  assert.deepEqual((await f.action('frame')).recordingAuthentication.actions, ['username', 'password']);
  // Observe the native default-button click in the same document before testing the actual navigation.
  await f.page.locator('form').first().evaluate(el => el.addEventListener('submit', event => event.preventDefault(), { once: true }));
  await f.page.getByLabel('Passphrase').focus();
  await f.interact({ type: 'key', key: 'Enter' });
  assert.deepEqual((await f.action('frame')).recordingAuthentication.actions, ['username', 'password', 'submit']);
  await f.click('Sign in');
  await f.page.waitForURL(origin + '/session');
  assert.equal(f.requests.filter(request => request.post).length, 1);
});

test('lease, current surface, empty fields and unambiguous same-origin form precede credential release', async t => {
  const f = await fixture(t);
  await assert.rejects(f.fill({ ...f.command, leaseId: randomUUID() }), failure('RECORDING_FILL_STALE'));
  await assert.rejects(f.fill({ ...f.command, frameId: randomUUID() }), failure('RECORDING_FILL_STALE'));
  await f.page.getByLabel('Member').fill('already populated');
  await assert.rejects(f.fill(), failure('RECORDING_FILL_NOT_EMPTY'));
  await f.page.getByLabel('Member').fill('');
  await f.page.locator('form').evaluate(form => { form.action = 'https://other.example.test/session'; });
  await assert.rejects(f.fill(), failure('RECORDING_FILL_FORM_UNAVAILABLE'));
  await f.page.locator('form').evaluate(form => { form.action = '/session'; form.append(form.querySelector('button').cloneNode(true)); });
  await assert.rejects(f.fill({ ...f.command, loginMode: 'ai', usernameLabel: undefined, passwordLabel: undefined, submitLabel: undefined }),
    failure('RECORDING_FILL_FORM_UNAVAILABLE'));
  assert.equal(f.releases(), 0);
});

test('document replacement during the private release writes neither value to the successor', async t => {
  const f = await fixture(t);
  await assert.rejects(f.fill(f.command, async () => { await f.page.reload(); return material; }), failure('RECORDING_FILL_STALE'));
  assert.equal(f.releases(), 1);
  assert.equal(await f.page.locator('input').evaluateAll(fields => fields.every(el => !el.value)), true);
});

test('a pre-authorization view retired during its capability check is replaced on the next read', async t => {
  const f = await fixture(t);
  const check = WorkspaceInteraction.prototype.checkSurface;
  t.mock.method(WorkspaceInteraction.prototype, 'checkSurface', async function (page, ...ids) {
    await page.setViewportSize({ width: 1100, height: 650 });
    return check.call(this, page, ...ids);
  }, { times: 1 });
  await assert.rejects(f.action('view'), failure('WORKSPACE_STALE_FRAME'));
  const { frame } = await f.action('view');
  assert.notEqual(frame.id, f.frame.id);
  assert.equal(frame.leaseId, f.frame.leaseId);
  assert.equal(frame.credentialFillSupported, true);
  assert.equal(f.releases(), 0);
});

test('reflected text and attributes stay masked and manual selection returns no credential metadata', async t => {
  const html = form + `<p><span id="published">${material.username}</span></p><div id="echo" style="width:260px;height:30px;background:white"></div>
    <button id="profile" style="width:240px;height:30px">Profile</button>
    <select id="drop"><option>Choice</option></select>
    <div id="badge" style="width:50px;height:30px;background:#00cc66"></div>
    <script>
    document.addEventListener('input', () => {
      const account=document.getElementById('member').value, pass=document.querySelector('[type=password]').value;
      document.getElementById('echo').textContent=account+' '+pass;
      document.getElementById('profile').setAttribute('aria-label', account);
      document.getElementById('drop').options[0].value=pass;
    });</script>`;
  const f = await fixture(t, html);
  await f.fill();
  const view = await f.action('view'), checkpoint = await f.action('frame');
  const { default: sharp } = await import('sharp');
  const points = [];
  for (const selector of ['#member','[type=password]','#echo','#profile','#drop','#published','#badge']) {
    const box = await f.page.locator(selector).boundingBox();
    points.push({ x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height / 2) });
  }
  for (const [surface, frame] of Object.entries({ view: view.frame, checkpoint: checkpoint.frame })) {
    const { data, info } = await sharp(Buffer.from(frame.image, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const colors = points.map(({x,y}) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)]);
    const near = (rgb, expected, tolerance) => rgb.length === expected.length
      && rgb.every((value, i) => Math.abs(value - expected[i]) <= tolerance);
    assert.ok(colors.slice(0, -1).every(rgb => near(rgb, [17, 24, 39], 8)), surface + ' masks private controls, echoes and printed account');
    // The JPEG encoder can shift a saturated swatch even at its center.
    assert.ok(near(colors.at(-1), [0, 204, 102], 20), surface + ' keeps the unrelated green badge visible');
    assert.deepEqual([frame.buttons,frame.inputs],[[],[]]);
  }
  const at = points[4];
  const result = await f.interact({ type: 'pointerDown', ...at }, view.frame);
  assert.equal(result.selection, null);
  await f.interact({ type: 'pointerUp', ...at }, view.frame);
  assert.ok(!Object.values(material).some(value => JSON.stringify(checkpoint.steps).includes(value)));
});

test('an uncertain partial form is closed before another view or checkpoint can read it', async t => {
  const f = await fixture(t, form + `<script>document.getElementById('member').oninput=() => {
    document.querySelector('[type=password]').replaceWith(document.createElement('input'));
  };</script>`);
  await assert.rejects(f.fill(), failure('RECORDING_FILL_UNCONFIRMED'));
  assert.equal(f.releases(), 1);
  assert.ok(f.page.isClosed());
  await assert.rejects(f.action('view'));
  await assert.rejects(f.action('frame'));
  assert.equal(f.requests.filter(r => r.post).length, 0);
});

test('network restriction survives a successful fill until operator submission and a clean document', async t => {
  const f = await fixture(t);
  await f.fill();
  const fetched = () => f.page.evaluate(async () => {
    try { await fetch('https://assets.example.test/tile', { mode: 'no-cors' }); return true; } catch { return false; }
  });
  assert.equal(await fetched(), false);
  assert.ok(f.requests.every(request => request.own));
  assert.throws(() => recordingPagePrivacy(f.page).check(), failure('login_network_origin_blocked'));
  await assert.rejects(f.action('view'), failure('WORKSPACE_FRAME_UNAVAILABLE'));
});

test('capability requires native authority and an advertised surface under its current revision', async t => {
  const f = await fixture(t);
  f.flow.egress.targetAuthority.revision = '2';
  await assert.rejects(f.fill(), failure('RECORDING_FILL_STALE'));
  f.flow.egress.targetAuthority = null;
  assert.equal((await f.action('view')).frame.credentialFillSupported, undefined);
  await assert.rejects(f.fill(), failure('RECORDING_FILL_UNAVAILABLE'));
  f.flow.desktop = { view() { throw new Error('unexpected desktop access'); }, close() {} };
  await assert.rejects(f.fill(), failure('RECORDING_FILL_UNAVAILABLE'));
  assert.equal(f.releases(), 0);
});

test('a clean submitted successor releases the temporary origin restriction and keeps recording', async t => {
  const f = await fixture(t);
  await f.fill();
  await f.click('Sign in');
  await f.page.waitForURL(origin + '/session');
  const view = await f.action('view');
  assert.ok(view.frame.image);
  assert.equal((await f.action('frame')).recordingAuthentication.state, 'complete');
  // The fixture router accepts this harmless asset; production target policy independently controls it.
  const fetched = await f.page.evaluate(async () => {
    try { await fetch('https://assets.example.test/tile', { mode: 'no-cors' }); return true; } catch { return false; }
  });
  assert.equal(fetched, true);
  assert.ok(f.requests.some(request => !request.own));
  await f.click('Save report');
  assert.deepEqual((await f.action('stop')).steps.map(step => step.target), ['Save report']);
});

test('denied script assets, styles and fonts after sign-in leave masked frames and business recording available', async t => {
  const successor = '<link rel="stylesheet" href="https://style.example.test/type.css?family=Fixture">'
    + '<style>@font-face{font-family:Fixture;src:url(https://font.example.test/type.woff2)}h1{font-family:Fixture}</style>'
    + '<h1>Success</h1><button>Save report</button><script src="https://jquery.example.test/jquery-3.5.1.min.js"></script>'
    + '<script src="https://bootstrap.example.test/bootstrap/4.3.1/js/bootstrap.min.js"></script>';
  const arrivals = [];
  const server = createServer((req, res) => {
    req.resume();
    if (req.url === '/session' && req.method === 'POST') {
      arrivals.push('POST');
      res.writeHead(303, { location: '/loginSuccess/' }).end();
    } else if (req.url === '/loginSuccess/' && req.method === 'GET') {
      arrivals.push('GET');
      res.writeHead(200, { 'content-type': 'text/html' }).end(successor);
    } else res.writeHead(200, { 'content-type': 'text/html' }).end(form);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const site = 'http://127.0.0.1:' + server.address().port;
  const f = await fixture(t, form, manual, site);
  let routedRedirects = 0;
  await f.page.context().route(site + '/loginSuccess/', route => { routedRedirects++; return route.fallback(); });
  const denied = [];
  f.page.on('requestfailed', request => {
    if (request.method() === 'GET' && new URL(request.url()).origin !== site) denied.push(request.resourceType());
  });
  await f.fill();
  await f.click('Sign in');
  await f.page.waitForURL(site + '/loginSuccess/', { waitUntil: 'load', timeout: 5000 });
  await f.page.evaluate(async () => { await document.fonts.ready; });
  assert.deepEqual(denied.sort(), ['font', 'script', 'script', 'stylesheet']);
  assert.deepEqual(arrivals, ['POST', 'GET']);
  // Chromium follows the 303 to the real server without invoking a second Playwright route.
  assert.equal(routedRedirects, 0);
  assert.ok(f.requests.every(request => request.own));
  const privacy = recordingPagePrivacy(f.page);
  assert.doesNotThrow(() => privacy.check());
  assert.ok((await f.action('view')).frame.image);
  assert.ok((await f.action('frame')).frame.image);
  assert.equal(privacy.restricted, false);
  await f.click('Save report');
  const stopped = await f.action('stop');
  assert.deepEqual(stopped.recordingAuthentication.actions, ['username', 'password', 'submit']);
  assert.deepEqual(stopped.steps.map(step => step.target), ['Save report']);
});

test('a render-blocking stylesheet on the second document cannot outlive the private view budget', { timeout: 15000 }, async t => {
  const stylesheet = Promise.withResolvers();
  const allowPaint = Promise.withResolvers();
  const documents = new Map([
    ['/session', '<a href="/privacy/">Privacy Policy</a>'],
    ['/privacy/', '<link rel="stylesheet" href="/wait.css"><script></script><h1>Privacy Policy</h1>'],
  ]);
  const server = createServer(async (request, response) => {
    request.resume();
    if (request.url === '/wait.css') {
      stylesheet.resolve();
      await allowPaint.promise;
      response.writeHead(200, { 'content-type': 'text/css' }).end('h1 {color: teal}');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end(documents.get(request.url) ?? form);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { allowPaint.resolve(); return new Promise(resolve => server.close(resolve)); });
  const site = 'http://127.0.0.1:' + server.address().port;
  const f = await fixture(t, form, manual, site);
  await f.fill();
  await f.click('Sign in');
  await f.page.waitForURL(site + '/session');
  const success = (await f.action('view')).frame;
  assert.equal(recordingPagePrivacy(f.page).restricted, false);
  const box = await f.page.getByRole('link', { name: 'Privacy Policy' }).boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await f.interact({ type: 'pointerDown', ...at }, success);
  await f.interact({ type: 'pointerUp', ...at }, success);
  await f.page.waitForURL(site + '/privacy/', { waitUntil: 'commit' });
  await stylesheet.promise;
  let timer;
  try {
    // The fixture holds first paint until the worker has actually replied. Collector allows four seconds.
    const reading = f.action('view').then(() => 'PIXELS', error => error.message);
    const deadline = new Promise(resolve => { timer = setTimeout(() => resolve('NO_WORKER_REPLY'), 3200); });
    assert.equal(await Promise.race([reading, deadline]), 'WORKSPACE_FRAME_UNAVAILABLE');
    assert.deepEqual(await f.action('frame'), { recordingError: 'WORKSPACE_BUSY', steps: [] });
  } finally { clearTimeout(timer); allowPaint.resolve(); }
  await f.page.waitForLoadState('load');
  const next = (await f.action('view')).frame;
  assert.notEqual(next.id, success.id);
  assert.equal(next.leaseId, success.leaseId);
  assert.ok(next.image);
  const progress = await f.action('frame');
  assert.equal(progress.recordingAuthentication.state, 'complete');
  assert.deepEqual(progress.steps.map(step => [step.type, step.target, step.navigation]), [['tap', 'Privacy Policy', '/privacy/']]);
  assert.deepEqual((await f.action('stop')).steps, progress.steps);
});

test('late private pixels cannot release the login guard or overlap a fresh capture', async t => {
  const f = await fixture(t);
  const context = f.page.context(), openSession = context.newCDPSession.bind(context);
  const deliver = Promise.withResolvers();
  let delayPixels = false;
  const guardAtCapture = [];
  t.mock.method(context, 'newCDPSession', async page => {
    const session = await openSession(page), send = session.send.bind(session);
    t.mock.method(session, 'send', async (method, ...args) => {
      if (method !== 'Page.captureScreenshot' || !delayPixels) return send(method, ...args);
      guardAtCapture.push(recordingPagePrivacy(page).restricted);
      const reply = await send(method, ...args);
      await deliver.promise;
      return reply;
    });
    return session;
  });
  await f.fill();
  await f.click('Sign in');
  await f.page.waitForURL(origin + '/session');
  const privacy = recordingPagePrivacy(f.page);
  assert.equal(privacy.restricted, true);
  delayPixels = true;
  const fallback = setTimeout(deliver.resolve, 4000);
  try {
    await assert.rejects(privacy.capture({ type: 'jpeg', timeout: 1000 }), failure('WORKSPACE_FRAME_UNAVAILABLE'));
    await assert.rejects(privacy.capture({ type: 'jpeg', timeout: 100 }), failure('WORKSPACE_FRAME_UNAVAILABLE'));
    assert.deepEqual(guardAtCapture, [true]);
    assert.equal(privacy.restricted, true);
  } finally { clearTimeout(fallback); deliver.resolve(); }
  assert.ok((await f.action('view')).frame.image);
  assert.deepEqual(guardAtCapture, [true, true]);
  assert.equal(privacy.restricted, false);
});

test('late echoed labels and attributes cannot become public steps, navigation or picked assertions', async t => {
  const f = await fixture(t);
  await f.fill();
  await f.click('Sign in');
  await f.page.waitForURL(origin + '/session');
  await f.action('view');
  await f.page.evaluate(({ username, password }) => {
    const echo = document.createElement('button');
    echo.textContent = username; echo.setAttribute('data-testid', password); document.body.append(echo);
  }, material);
  const echo = await f.page.locator('button').last().boundingBox();
  const at = { x: echo.x + 4, y: echo.y + echo.height / 2 };
  await f.interact({ type: 'pointerDown', ...at });
  await f.interact({ type: 'pointerUp', ...at });
  await f.click('Save report');
  const stopped = await f.action('stop');
  assert.deepEqual(stopped.steps.map(step => step.target), ['Save report']);
  assert.ok(!Object.values(material).some(value => JSON.stringify(stopped).includes(value)));
  const pick = await f.interact({ type: 'pickAssertion', ...at });
  assert.equal(pick.assertionTarget, undefined);
});

test('a refused release returns a fixed code and never changes either field', async t => {
  const f = await fixture(t);
  await assert.rejects(f.fill(f.command, async () => { throw new Error(material.password); }), failure('RECORDING_FILL_UNAVAILABLE'));
  assert.equal(f.releases(), 1);
  assert.equal(await f.page.locator('input').evaluateAll(fields => fields.every(el => !el.value)), true);
  assert.deepEqual((await f.action('frame')).steps, []);
});
