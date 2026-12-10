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
import http from 'node:http';
import { chromium } from 'playwright';
import { BrowserRequestPolicy } from './browser-request-policy.mjs';
import { HiddenPolicyTarget } from './origin-policy-target.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
async function waitFor(promise) {
  let timer;
  try { return await Promise.race([promise, new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('CHECKPOINT_NOT_REACHED')), 4000);
  })]); } finally { clearTimeout(timer); }
}
async function fixture(fullChromium = false) {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true,
    ...(fullChromium ? { executablePath: chromium.executablePath() } : {}),
    args: ['--disable-http2', '--disable-quic'] });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  return { browser, context, page: await context.newPage() };
}

for (const mode of ['nonblank', 'second-page', 'child-frame', 'worker', 'foreign-page-context']) {
  test(`request policy rejects nonfresh startup: ${mode}`, { timeout: 12_000 }, async () => {
    const { browser, context, page } = await fixture();
    let foreign, gate, policyCalls = 0;
    try {
      if (mode === 'nonblank') await page.goto('data:text/html,<title>Fixture</title>');
      if (mode === 'second-page') await context.newPage();
      if (mode === 'child-frame') await page.evaluate(() => { document.body.append(document.createElement('iframe')); });
      if (mode === 'worker') await page.evaluate(() => new Promise(resolve => {
        const worker = new Worker(URL.createObjectURL(new Blob(["postMessage('ready');setInterval(()=>{},1000)"], { type: 'application/javascript' })));
        worker.onmessage = () => resolve(); window.fixtureWorker = worker;
      }));
      if (mode === 'foreign-page-context') { foreign = await browser.newContext(); await foreign.newPage(); }
      gate = new BrowserRequestPolicy({ browser, context, page,
        policy: { request: value => { policyCalls++; return value.resume(); } } });
      await assert.rejects(gate.initialize(), error => error?.code === 'DOMAIN_UNVERIFIED');
      assert.equal(gate.available, false); assert.equal(policyCalls, 0); assert.equal(context.pages().length, 0);
    } finally { await gate?.close().catch(() => {}); await foreign?.close(); await browser.close(); }
  });
}

test('request policy preserves the native windowless control target', { skip: process.platform !== 'linux', timeout: 12_000 }, async () => {
  // A windowless chrome://policy target requires full Chromium, not headless-shell.
  const { browser, context, page } = await fixture(true), control = new HiddenPolicyTarget();
  let gate;
  try {
    await control.open(browser); assert.equal(control.available, true);
    gate = new BrowserRequestPolicy({ browser, context, page, policy: { request: value => value.discard() } });
    await gate.initialize(); assert.equal(gate.available, true);
  } finally { await gate?.close().catch(() => {}); await control.close(); await browser.close(); }
});

test('a root session returned after shutdown cannot install interception', { timeout: 12_000 }, async () => {
  const { browser, context, page } = await fixture(), created = deferred(), release = deferred();
  const methods = [];
  let detached = 0, policyCalls = 0;
  const facade = { isConnected: () => browser.isConnected(), newBrowserCDPSession: async () => {
    const root = await browser.newBrowserCDPSession(), send = root.send.bind(root), detach = root.detach.bind(root);
    root.send = (method, params) => { methods.push(method); return send(method, params); };
    root.detach = () => { detached++; return detach(); };
    created.resolve(); await release.promise; return root;
  } };
  const gate = new BrowserRequestPolicy({ browser: facade, context, page,
    policy: { request: value => { policyCalls++; return value.resume(); } } });
  try {
    const initialized = gate.initialize();
    const rejected = assert.rejects(initialized, error => error?.code === 'DOMAIN_UNVERIFIED');
    await waitFor(created.promise); await gate.close(); assert.equal(context.pages().length, 0);
    release.resolve(); await rejected;
    assert.equal(methods.includes('Fetch.enable'), false); assert.equal(detached, 1); assert.equal(policyCalls, 0);
  } finally { release.resolve(); await gate.close().catch(() => {}); await browser.close(); }
});

test('close aborts the first document while its ownership lookup is still pending', { timeout: 12_000 }, async () => {
  const { browser, context, page } = await fixture(), reached = deferred(), release = deferred();
  let requests = 0, policyCalls = 0, armed = false;
  const server = http.createServer((request, response) => { requests++; response.end('<title>First document</title>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const facade = { isConnected: () => browser.isConnected(), newBrowserCDPSession: async () => {
    const root = await browser.newBrowserCDPSession(), send = root.send.bind(root);
    root.send = (method, params) => method !== 'Target.getTargets' || !armed ? send(method, params)
      : send(method, params).then(async result => { reached.resolve(); await release.promise; return result; });
    return root;
  } };
  const gate = new BrowserRequestPolicy({ browser: facade, context, page,
    policy: { request: value => { policyCalls++; return value.resume(); } } });
  try {
    await gate.initialize(); armed = true;
    const navigation = page.goto(`http://127.0.0.1:${server.address().port}/`, { timeout: 4000 }).catch(() => {});
    await waitFor(reached.promise); assert.equal(requests, 0); assert.equal(policyCalls, 0);
    await gate.close(); release.resolve(); await navigation; await delay(100);
    assert.equal(requests, 0); assert.equal(policyCalls, 0); assert.equal(context.pages().length, 0);
  } finally {
    release.resolve(); await gate.close().catch(() => {}); await browser.close();
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
});

test('cancelled native requests leave no abort backlog for context close', { timeout: 20_000 }, async () => {
  const { browser, context, page } = await fixture();
  let posts = 0, held, failure;
  const aborts = [];
  const server = http.createServer((request, response) => {
    if (request.method === 'POST') posts++;
    response.end('<title>Cancellation fixture</title>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const facade = { isConnected: () => browser.isConnected(), newBrowserCDPSession: async () => {
    const root = await browser.newBrowserCDPSession(), send = root.send.bind(root);
    root.send = (method, params) => {
      if (method === 'Fetch.failRequest') aborts.push(params.requestId);
      return send(method, params);
    };
    return root;
  } };
  const gate = new BrowserRequestPolicy({ browser: facade, context, page,
    onFailure: error => { failure = error?.code ?? 'FAILED'; },
    policy: { request: value => {
      if (['fetch', 'xhr'].includes(value.resourceType)) { held = value; return; }
      return value.resume();
    } } });
  try {
    await gate.initialize(); await page.goto(`http://127.0.0.1:${server.address().port}/`);
    for (let attempt = 0; attempt < 16; attempt++) {
      held = undefined;
      await page.evaluate(() => {
        window.fixtureAbort = new AbortController();
        void fetch('/held', { method: 'POST', body: 'synthetic', signal: window.fixtureAbort.signal }).catch(() => {});
      });
      for (let i = 0; !held && i < 100; i++) await delay(10);
      assert(held); assert.equal(held.isCurrent(), true);
      await page.evaluate(() => window.fixtureAbort.abort());
      for (let i = 0; held.isCurrent() && i < 100; i++) await delay(10);
      assert.equal(held.isCurrent(), false);
      await held.discard(); await assert.rejects(held.resume(), /DOMAIN_STALE/);
    }
    const beforeClose = aborts.length;
    await gate.close();
    assert.equal(aborts.length, beforeClose, 'Cancelled requests must be retired before context close');
    assert.equal(posts, 0); assert.equal(failure, undefined);
  } finally {
    await gate.close().catch(() => {}); await browser.close();
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
});

for (const mode of ['normal', 'context-close-fails', 'context-close-hangs']) {
  test(`close blocks pending and future requests before releasing interception: ${mode}`, { timeout: 15_000 }, async () => {
    const { browser, context: realContext, page } = await fixture(), reached = deferred(), release = deferred();
    let armed = false, closing = false, holdLookup = false, contextClosed = false, detachedLive = false, detaches = 0, policyCalls = 0;
    const received = { pending: 0, afterClose: 0 };
    const server = http.createServer((request, response) => {
      if (request.url === '/pending') received.pending++;
      if (request.url === '/after-close') received.afterClose++;
      response.end('<title>Close fixture</title>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    realContext.on('close', () => { contextClosed = true; });
    const context = mode === 'normal' ? realContext : new Proxy(realContext, { get(target, key) {
      if (key === 'close') return () => mode === 'context-close-hangs'
        ? new Promise(() => {}) : Promise.reject(new Error('INJECTED_CLOSE_FAILURE'));
      const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
    } });
    const facade = { isConnected: () => browser.isConnected(), newBrowserCDPSession: async () => {
      const root = await browser.newBrowserCDPSession(), send = root.send.bind(root), detach = root.detach.bind(root);
      root.on('Fetch.requestPaused', event => { if (armed && event.resourceType === 'Document') holdLookup = true; });
      root.send = (method, params) => {
        if (method !== 'Target.getTargets' || !holdLookup) return send(method, params);
        holdLookup = false;
        return send(method, params).then(async result => { reached.resolve(); await release.promise; return result; });
      };
      root.detach = () => { detaches++; detachedLive ||= !contextClosed; return detach(); };
      return root;
    } };
    const gate = new BrowserRequestPolicy({ browser: facade, context, page,
      policy: { request: value => {
        // Bootstrap resources can finish while the popup's document lookup is held.
        if (value.kind === 'DOCUMENT' || closing) policyCalls++;
        return value.resume();
      } } });
    try {
      await gate.initialize(); await page.goto(`http://127.0.0.1:${server.address().port}/`);
      policyCalls = 0; armed = true;
      await page.evaluate(url => { window.open(url); }, `http://127.0.0.1:${server.address().port}/pending`);
      await waitFor(reached.promise);
      assert.equal(policyCalls, 0); assert.equal(received.pending, 0);
      closing = true;
      if (mode === 'normal') await gate.close();
      else await assert.rejects(gate.close(), error => error?.code === 'DOMAIN_CLEANUP_PARTIAL' && error.cleanupStatus === 'PARTIAL');
      if (contextClosed) await assert.rejects(realContext.newPage());
      else assert.equal(await page.evaluate(async () => {
        try { await fetch('/after-close', { method: 'POST', body: 'synthetic' }); return false; } catch { return true; }
      }), true);
      release.resolve(); await delay(100);
      assert.deepEqual(received, { pending: 0, afterClose: 0 }); assert.equal(policyCalls, 0);
      assert.equal(gate.available, false); assert.equal(detachedLive, false);
      assert.equal(detaches, mode === 'normal' ? 1 : 0);
    } finally {
      release.resolve(); await gate.close().catch(() => {}); await realContext.close(); await browser.close();
      server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    }
  });
}
