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

test('native request gate checks every redirect, popup, frame and worker before transmission', { timeout: 25_000 }, async t => {
  const received = new Map(), observed = [];
  const server = http.createServer((request, response) => {
    received.set(request.url, (received.get(request.url) ?? 0) + 1);
    if (request.url === '/redirect') { response.writeHead(307, { location: `http://localhost:${server.address().port}/blocked-post` }); response.end(); }
    else if (request.url === '/worker-redirect') { response.writeHead(307, { location: `http://localhost:${server.address().port}/blocked-worker` }); response.end(); }
    else if (request.url === '/worker.js') {
      response.setHeader('content-type', 'application/javascript');
      response.end("fetch('/worker-redirect').catch(() => {}); postMessage('ready')");
    } else { response.setHeader('content-type', 'text/html'); response.end('<title>Gate fixture</title>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    return closed;
  });
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true, args: ['--disable-http2', '--disable-quic'] });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  let failed;
  const policy = { request: async value => {
    observed.push({ origin: value.origin, kind: value.kind, resourceType: value.resourceType, navigation: value.navigation });
    if (new URL(value.origin).hostname === 'localhost') await value.discard(); else await value.resume();
  } };
  const gate = new BrowserRequestPolicy({ browser, context, page, policy, onFailure: error => { failed = { code: error?.code, method: error?.method }; } });
  try {
    await gate.initialize(); assert.equal(gate.available, true);
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const errorDocument = page.waitForEvent('domcontentloaded');
    await page.evaluate(() => {
      const form = document.createElement('form'); form.method = 'POST'; form.action = '/redirect';
      document.body.append(form); form.submit();
    });
    await errorDocument;
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(port => {
      const frame = document.createElement('iframe'); frame.src = `http://localhost:${port}/blocked-frame`; document.body.append(frame);
      window.open(`http://localhost:${port}/blocked-popup`);
      const worker = new Worker('/worker.js'); worker.onmessage = () => { window.workerReady = true; };
    }, server.address().port);
    await page.waitForFunction(() => document.querySelector('iframe')?.contentWindow !== null && window.workerReady === true);
    await new Promise(resolve => setTimeout(resolve, 500));
    for (const path of ['/blocked-post', '/blocked-frame', '/blocked-popup', '/blocked-worker']) assert.equal(received.get(path) ?? 0, 0, path);
    assert(observed.some(value => value.navigation === 'REDIRECT'));
    assert(observed.some(value => value.navigation === 'POPUP'));
    assert(observed.some(value => value.navigation === 'FRAME'));
    assert(observed.some(value => ['xhr', 'fetch'].includes(value.resourceType)), JSON.stringify({ observed, failed }));
    assert.equal(failed, undefined);
    assert.equal(JSON.stringify(observed).includes('blocked-post'), false);
  } finally {
    await gate.close(); await browser.close();
  }
});

test('a held native POST resumes the original request exactly once and cancellation cannot replay it', { timeout: 15_000 }, async t => {
  let posts = 0, held;
  const server = http.createServer((request, response) => {
    if (request.method === 'POST') posts++;
    response.end('<title>Request fixture</title><form method="POST" action="/submit"><button>Submit</button></form>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    return closed;
  });
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  const context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage();
  let initial = true, authorized = false;
  const policy = { request: value => {
    if (value.kind === 'DOCUMENT' && !initial && !authorized) { held = value; return; }
    return value.resume();
  } };
  const gate = new BrowserRequestPolicy({ browser, context, page, policy });
  try {
    await gate.initialize(); await page.goto(`http://127.0.0.1:${server.address().port}/`); initial = false;
    await page.getByRole('button').click({ noWaitAfter: true });
    for (let i = 0; !held && i < 40; i++) await new Promise(resolve => setTimeout(resolve, 25));
    assert(held); assert.equal(posts, 0); assert.equal(held.isCurrent(), true);
    authorized = true;
    await held.resume(); await page.waitForURL('**/submit'); assert.equal(posts, 1);
    await assert.rejects(held.resume(), /DOMAIN_STALE/); assert.equal(posts, 1);
    held = undefined; authorized = false;
    await page.getByRole('button').click({ noWaitAfter: true });
    for (let i = 0; !held && i < 40; i++) await new Promise(resolve => setTimeout(resolve, 25));
    assert(held); await held.discard(); assert.equal(held.isCurrent(), false);
    await assert.rejects(held.resume(), /DOMAIN_STALE/); assert.equal(posts, 1);
  } finally { await gate.close(); await browser.close(); }
});

test('a bare HTTP request gate cannot claim managed WebSocket coverage', { timeout: 10_000 }, async () => {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true });
  const context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage();
  const gate = new BrowserRequestPolicy({ browser, context, page, policy: { request: value => value.resume() } });
  try {
    await gate.initialize(); assert.equal(gate.available, true); assert.equal(gate.nativeWebSocketCoverage, false);
    await assert.rejects(gate.applyTargetPolicy({ protocol: 'managed-target-v1' }), /DOMAIN_UNVERIFIED/);
    assert.equal(await page.evaluate(() => typeof window.__pwWebSocketDispatch), 'undefined');
  } finally { await gate.close(); await browser.close(); }
});
