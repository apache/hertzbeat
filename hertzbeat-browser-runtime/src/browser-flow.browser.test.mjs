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
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute } from './worker.mjs';
import { observedPageResponse, observeReadinessRequests, waitForPageReady } from './page-readiness.mjs';
import { assertBrowserState } from './browser-assertion.mjs';
import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';

test('readiness accepts the visible copy of a repeated selector or banner', async t => {
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.setContent('<p class="status" hidden>Results ready</p><p class="status">Results ready ×</p>');
    await t.test('selector', () => waitForPageReady(page, '', 1500, { selector: '.status' }));
    await t.test('text', () => waitForPageReady(page, 'Results ready', 1500));
  } finally { await browser.close(); }
});

test('readiness waits for the rendered text of a visible banner', async t => {
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<p>Status <span hidden>complete</span></p>');
  await assert.rejects(waitForPageReady(page, 'Status complete', 700), /page_ready_timeout/);
  await page.locator('span').evaluate(element => { element.hidden = false; });
  await waitForPageReady(page, 'STATUS    COMPLETE', 1500);
});

test('request assertions follow the active document across sites with the same endpoint path', async t => {
  async function site(status) {
    const server = createServer((req, res) => {
      if (req.url === '/status') res.writeHead(status, {
        'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store',
      }).end(status === 204 ? undefined : 'ready');
      else res.writeHead(200, { 'Content-Type': 'text/html' }).end('<main>Results</main>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
    return 'http://127.0.0.1:' + server.address().port;
  }
  const first = await site(200);
  const second = await site(204);
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  const page = await browser.newPage();
  const responses = new Map();
  observeReadinessRequests(page, responses);
  const check = value => assertBrowserState(page, { type: 'assertRequest', target: '/status', value }, responses);
  async function fetchStatus(origin) {
    const url = origin + '/status';
    await Promise.all([
      page.waitForEvent('requestfinished', { predicate: request => request.url() === url, timeout: 5000 }),
      page.evaluate(url => fetch(url).then(response => response.text()), url),
    ]);
  }
  await page.goto(first);
  await fetchStatus(first);
  await check('200');
  await page.goto(second);
  await fetchStatus(first);
  await assert.rejects(check('200'), /assertion_failed/);
  await fetchStatus(second);
  await waitForPageReady(page, 'Results', 2000, { requestPath: '/status', responses });
  await check('204');
  await fetchStatus(first);
  await check('204');
});

test('a pending navigation cannot carry an outgoing page request into the next document', { timeout: 10000 }, async t => {
  const navigation = Promise.withResolvers();
  const signal = Promise.withResolvers();
  const server = createServer((req, res) => {
    if (req.url === '/next') navigation.resolve(res);
    else if (req.url === '/signal') signal.resolve(res);
    else if (req.url === '/status') res.writeHead(200).end('ready');
    else res.writeHead(200, { 'Content-Type': 'text/html' })
      .end('<script>fetch("/signal").then(r => r.text()).then(() => fetch("/status"))</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  const page = await browser.newPage();
  const responses = new Map();
  observeReadinessRequests(page, responses);
  const check = target => assertBrowserState(page, { type: 'assertRequest', target, value: '200' }, responses);
  await page.goto(origin + '/old');
  const gate = await signal.promise;
  const committed = page.goto(origin + '/next');
  const next = await navigation.promise;
  try {
    const oldRequest = page.waitForEvent('requestfinished', request => request.url() === origin + '/status');
    gate.end('continue');
    await oldRequest;
  } finally {
    next.writeHead(200, { 'Content-Type': 'text/html' }).end('<main>Next</main>');
    await committed;
  }
  await check('/next');
  await assert.rejects(check('/status'), /assertion_failed/);
  await Promise.all([
    page.waitForEvent('requestfinished', request => request.url() === origin + '/status'),
    page.evaluate(() => fetch('/status').then(response => response.text())),
  ]);
  await check('/status');
});

test('readiness requires the request, element and text to stay current through rendering', async t => {
  const server = createServer((request, response) => {
    if (request.url === '/status') response.writeHead(204).end();
    else response.writeHead(200, { 'Content-Type': 'text/html' }).end('<main id="ready">Orders</main>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  for (const condition of ['request', 'element', 'text']) {
    await t.test(condition, async t => {
      const page = await browser.newPage();
      t.after(() => page.close());
      const responses = new Map();
      observeReadinessRequests(page, responses);
      await page.goto(origin + '/orders');
      const loadStatus = () => Promise.all([
        page.waitForEvent('requestfinished', request => request.url() === origin + '/status'),
        page.evaluate(() => fetch('/status').then(response => response.text())),
      ]);
      await loadStatus();
      const options = { requestPath: '/status', selector: '#ready', responses };
      const ready = waitForPageReady(page, 'Orders', 1800, options);
      ready.catch(() => {});
      // Change a signal after all three were observed, during the rendering stability window.
      await page.waitForFunction(() => Boolean(window.__hbReadiness));
      if (condition === 'request') await page.evaluate(() => history.pushState(null, '', '/next'));
      if (condition === 'element') await page.locator('main').evaluate(element => element.removeAttribute('id'));
      if (condition === 'text') await page.locator('main').evaluate(element => { element.textContent = 'Loading'; });
      await assert.rejects(ready, /page_ready_timeout/);
      await loadStatus();
      await page.locator('main').evaluate(element => { element.id = 'ready'; element.textContent = 'Orders'; });
      await waitForPageReady(page, 'Orders', 2000, options);
    });
  }
});

test('request checks require fresh evidence after a same-document business route change', async t => {
  const server = createServer((request, response) => {
    if (request.url === '/status') response.writeHead(204).end();
    else response.writeHead(200, { 'Content-Type': 'text/html' }).end('<main>Orders</main>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch(browserLaunchOptions());
  t.after(() => browser.close());
  const page = await browser.newPage();
  const responses = new Map();
  observeReadinessRequests(page, responses);
  const check = (path, status) => assertBrowserState(page, {
    type: 'assertRequest', target: path, value: status,
  }, responses);
  async function loadStatus() {
    await Promise.all([
      page.waitForEvent('requestfinished', request => request.url() === origin + '/status'),
      page.evaluate(() => fetch('/status').then(response => response.text())),
    ]);
  }
  async function changeRoute(url) {
    await Promise.all([
      page.waitForEvent('framenavigated', frame => frame === page.mainFrame() && frame.url() === origin + url),
      page.evaluate(path => history.pushState(null, '', path), url),
    ]);
  }

  await page.goto(origin + '/orders?page=1#/list');
  await check('/orders', '200');
  await loadStatus();
  await check('/status', '204');
  for (const path of ['/orders?page=1#/details', '/orders?page=2#/details', '/cart']) {
    await changeRoute(path);
    await assert.rejects(check('/status', '204'), /assertion_failed/);
    await loadStatus();
    await check('/status', '204');
  }
  await changeRoute('/cart#summary');
  await check('/status', '204');
  await changeRoute('/cart#');
  await check('/status', '204');
});

test('open, readiness and multiple checks share one page without treating a map as loaded data', async () => {
  let navigations = 0;
  const server = createServer((req, res) => {
    if (req.url !== '/') { res.writeHead(404).end(); return; }
    navigations++;
    res.setHeader('Content-Type', 'text/html');
    res.end('<main><h1>Map</h1><p aria-busy="true">Loading</p></main><script>setTimeout(()=>{document.querySelector("p").outerHTML="<p>Data ready: 0 rows</p>"},900)</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const artifactDir = await mkdtemp(join(tmpdir(), 'hb-flow-'));
  const previous = process.env.HERTZBEAT_BROWSER_ADAPTER;
  process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
  const flow = {};
  const run = (phase, steps = [], readyText = '') => execute({protocolVersion:2,runId:`phase-${phase}-${Date.now()}`,timeoutMs:3000,
    task:{id:'1',url,phase,steps,readyText}}, {flow,artifactDir});
  try {
    assert.equal((await run('open')).status, 'PASSED');
    assert.equal((await run('ready', [], 'Data ready: 0 rows')).status, 'PASSED');
    assert.equal((await run('check', [{type:'assert',target:'Data ready: 0 rows'}])).status, 'PASSED');
    assert.equal((await run('check', [{type:'assert',target:'Map'}])).status, 'PASSED');
    const failed = await run('check', [{type:'assert',target:'Missing business condition'}]);
    assert.equal(failed.failureKind, 'BUSINESS_ASSERTION_FAILURE');
    assert.equal(failed.cleanupStatus, 'RETAINED');
    assert.equal((await run('check', [{type:'assert',target:'Map'}])).status, 'PASSED');
    assert.equal(navigations, 1);
    assert.equal(flow.page.isClosed(), false);
  } finally {
    await flow.browser?.close();
    if(previous===undefined)delete process.env.HERTZBEAT_BROWSER_ADAPTER;else process.env.HERTZBEAT_BROWSER_ADAPTER=previous;
    await new Promise(resolve=>server.close(resolve));
    await rm(artifactDir,{recursive:true,force:true});
  }
});

test('login is separate, failures stop the flow and readiness cannot accept a permanent busy page', async () => {
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<label>Account<input id="account"></label><label>Password<input id="password" type="password"></label><button>Sign in</button><script>document.querySelector("button").onclick=()=>{if(document.querySelector("#password").value==="synthetic-good")document.body.innerHTML="<h1>Workspace</h1><p aria-busy=true>Loading</p>";else document.body.insertAdjacentHTML("beforeend","<p>Workspace</p>")}</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const artifactDir = await mkdtemp(join(tmpdir(), 'hb-flow-auth-'));
  const previous = process.env.HERTZBEAT_BROWSER_ADAPTER;
  process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
  try {
    for (const good of [true, false]) {
      const flow = {};
      const login = {origin:new URL(url).origin,username:'synthetic-account',password:good?'synthetic-good':'synthetic-bad',
        mode:'manual',usernameLabel:'Account',passwordLabel:'Password',submitLabel:'Sign in',readyText:'Workspace'};
      const run = phase => execute({protocolVersion:2,runId:`auth-${phase}`,timeoutMs:1500,task:{id:'1',url,phase,steps:[],login}}, {flow,artifactDir});
      try {
        assert.equal((await run('open')).status,'PASSED');
        assert.equal(flow.cacheIneligible, true);
        assert.equal(await flow.page.locator('#account').inputValue(),'');
        const result = await run('login');
        assert.equal(result.status,good?'PASSED':'FAILED');
        if (good) {
          const ready = await run('ready');
          assert.equal(ready.failureKind,'PAGE_READY_TIMEOUT');
        } else assert.equal(result.failureKind,'LOGIN_TIMEOUT');
        assert.equal(flow.browser,undefined);
      } finally { await flow.browser?.close(); }
    }
  } finally {
    if(previous===undefined)delete process.env.HERTZBEAT_BROWSER_ADAPTER;else process.env.HERTZBEAT_BROWSER_ADAPTER=previous;
    await new Promise(resolve=>server.close(resolve));
    await rm(artifactDir,{recursive:true,force:true});
  }
});

test('late response completion cannot overwrite newer load failures or restore evicted observations', async () => {
  const pending = [];
  const server = createServer((req, res) => {
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<main>Ready</main>'); return; }
    if (req.url === '/same' && pending.length === 0 || req.url === '/evicted') {
      res.writeHead(200, {'Content-Type':'text/plain'}); res.write('pending'); pending.push(res); return;
    }
    res.writeHead(req.url === '/same' ? 500 : 200).end('finished');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const artifactDir = await mkdtemp(join(tmpdir(), 'hb-flow-response-'));
  const flow = {};
  try {
    assert.equal((await execute({protocolVersion:2,runId:'response-order',timeoutMs:3000,
      task:{id:'1',url,phase:'open',steps:[]}}, {flow,artifactDir})).status, 'PASSED');
    await flow.page.evaluate(async () => {
      await fetch('/same');
      await fetch('/same');
      await fetch('/evicted');
    });
    pending[0].end('done');
    await flow.page.waitForFunction(() => performance.getEntriesByName(location.origin + '/same').length >= 2);
    assert.equal(observedPageResponse(flow.page, flow.state.responses, '/same').status, 500);
    await flow.page.evaluate(async () => {
      for(let i=0;i<205;i++) await fetch('/entry-' + i);
    });
    pending[1].end('done');
    await flow.page.waitForFunction(() => performance.getEntriesByName(location.origin + '/evicted').length === 1);
    assert.equal(observedPageResponse(flow.page, flow.state.responses, '/evicted'), undefined);
    assert.ok(flow.state.responses.size <= 200);
    await flow.page.evaluate(() => fetch('/previous').then(response => response.text()));
    await waitForPageReady(flow.page, '', 2000, { requestPath: '/previous', responses: flow.state.responses });
    await flow.page.goto(url);
    assert.equal(observedPageResponse(flow.page, flow.state.responses, '/previous'), undefined, 'a new document must supply its own request evidence');
  } finally {
    pending.forEach(response => response.end());
    await flow.browser?.close();
    await new Promise(resolve => server.close(resolve));
    await rm(artifactDir,{recursive:true,force:true});
  }
});

test('explicit login completes on the opened page before delayed data readiness and screenshot assertion', async () => {
  let navigations = 0;
  const server = createServer((req, res) => {
    if (req.url !== '/') { res.writeHead(404).end(); return; }
    navigations++;
    res.setHeader('Content-Type', 'text/html');
    res.end('<label>Account<input id="account"></label><label>Password<input type="password"></label><button>Sign in</button><script>document.querySelector("button").onclick=()=>{document.body.innerHTML="<h1>Workspace</h1><p aria-busy=true>Loading</p>";setTimeout(()=>document.querySelector("p").outerHTML="<p>Data ready</p>",900)}</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const artifactDir = await mkdtemp(join(tmpdir(), 'hb-explicit-auth-'));
  const previous = process.env.HERTZBEAT_BROWSER_ADAPTER;
  process.env.HERTZBEAT_BROWSER_ADAPTER = 'deterministic-test';
  const flow = {};
  const run = (phase, fields = {}) => execute({protocolVersion:2,runId:`explicit-${phase}`,timeoutMs:5000,
    task:{id:'1',url,phase,steps:[],...fields}}, {flow,artifactDir});
  try {
    const login = {origin:new URL(url).origin,username:'synthetic-account',password:'synthetic-only',mode:'manual',
      usernameLabel:'Account',passwordLabel:'Password',submitLabel:'Sign in',readyText:'Workspace'};
    const premature = {};
    try {
      const invoke = phase => execute({protocolVersion:2,runId:`premature-${phase}`,timeoutMs:5000,
        task:{id:'1',url,phase,steps:[],login}}, {flow:premature,artifactDir});
      assert.equal((await invoke('open')).status, 'PASSED');
      assert.equal((await invoke('ready')).failureKind, 'AUTH_REQUIRED');
      assert.equal(premature.browser, undefined);
    } finally { await premature.browser?.close(); }
    assert.equal((await run('open', {login})).status, 'PASSED');
    assert.equal(await flow.page.locator('#account').inputValue(), '');
    assert.equal((await run('login', {login})).status, 'PASSED');
    assert.equal((await run('ready', {readyText:'Data ready'})).status, 'PASSED');
    const check = await run('check', {steps:[{type:'assert',target:'Data ready'}]});
    assert.equal(check.status, 'PASSED');
    assert.equal(check.artifactStatus, 'COMPLETE');
    assert.ok((await stat(check.screenshot)).size > 0);
    assert.equal(navigations, 2);
  } finally {
    await flow.browser?.close();
    if(previous===undefined)delete process.env.HERTZBEAT_BROWSER_ADAPTER;else process.env.HERTZBEAT_BROWSER_ADAPTER=previous;
    await new Promise(resolve=>server.close(resolve));
    await rm(artifactDir,{recursive:true,force:true});
  }
});
