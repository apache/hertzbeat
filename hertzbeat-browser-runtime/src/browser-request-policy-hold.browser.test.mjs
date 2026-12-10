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

test('cross-process popup POST remains held beyond renderer probe timeout, preserves original once, gates307 and cannot replay cancellation', { timeout: 15000 }, async t => {
  let posts = 0, denied = 0, originalBody = false, held, authorized = false, failed;
  const observed = [], server = http.createServer((request, response) => {
    if (request.url === '/post') {
      posts++;
      let body = ''; request.on('data', value => { body += value; });
      request.on('end', () => { originalBody = request.method === 'POST' && body === 'fixture=original-once'; });
      response.writeHead(307, { location: `http://127.0.0.1:${server.address().port}/denied` }); response.end();
    } else if (request.url === '/denied') { denied++; response.end('<title>Unexpected</title>'); }
    else response.end('<title>Popup POST fixture</title>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    return closed;
  });
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true, args: ['--disable-http2', '--disable-quic'] });
  const context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage();
  const policy = { request: value => {
    observed.push({ origin: value.origin, kind: value.kind, navigation: value.navigation });
    if (value.kind === 'DOCUMENT' && value.navigation === 'REDIRECT') return value.discard();
    if (value.kind === 'DOCUMENT' && new URL(value.origin).hostname === 'localhost' && !authorized) { held = value; return; }
    return value.resume();
  } };
  const gate = new BrowserRequestPolicy({ browser, context, page, policy, onFailure: error => { failed = error?.code ?? 'FAILED'; } });
  const openPost = () => page.evaluate(url => {
    const form = document.createElement('form'); form.method = 'POST'; form.action = url; form.target = '_blank';
    const input = document.createElement('input'); input.name = 'fixture'; input.value = 'original-once';
    form.append(input); document.body.append(form); form.submit();
  }, `http://localhost:${server.address().port}/post`);
  const wait = async predicate => { for (let i = 0; i < 160 && !predicate(); i++) await new Promise(resolve => setTimeout(resolve, 10)); assert(predicate()); };
  try {
    await gate.initialize(); await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await openPost(); await wait(() => Boolean(held));
    assert.equal(held.navigation, 'POPUP'); assert.equal(held.kind, 'DOCUMENT'); assert.equal(posts, 0);
    await new Promise(resolve => setTimeout(resolve, 2300));
    assert.equal(posts, 0); assert.equal(gate.available, true); assert.equal(failed, undefined); assert.equal(held.isCurrent(), true);
    authorized = true; const first = held; await first.resume();
    await wait(() => observed.some(value => value.navigation === 'REDIRECT'));
    assert.equal(posts, 1); assert.equal(denied, 0); assert.equal(originalBody, true);
    await assert.rejects(first.resume(), /DOMAIN_STALE/); assert.equal(posts, 1);
    held = undefined; authorized = false; await openPost(); await wait(() => Boolean(held));
    const cancelled = held; await cancelled.discard();
    assert.equal(cancelled.isCurrent(), false); await assert.rejects(cancelled.resume(), /DOMAIN_STALE/);
    assert.equal(posts, 1); assert.equal(denied, 0); assert.equal(failed, undefined);

  } finally {
    await gate.close(); await browser.close();

  }
});

test('a pending worker script does not start renderer probe deadlines or transmit before approval', { timeout: 12000 }, async t => {
  let scripts = 0, held, failed, authorizedResources = false; const observed = [], heldResources = [];
  const server = http.createServer((request, response) => {
    if (request.url === '/worker.js') { scripts++; response.setHeader('content-type', 'application/javascript'); response.end("postMessage('ready')"); }
    else response.end('<title>Worker hold fixture</title>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    return closed;
  });
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true }), context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage();
  const gate = new BrowserRequestPolicy({ browser, context, page, onFailure: error => { failed = error?.code ?? 'FAILED'; }, policy: {
    request: value => { observed.push({ origin: value.origin, kind: value.kind, resourceType: value.resourceType });
      if (value.kind === 'PRIVATE_RESOURCE' && !authorizedResources) { held = value; heldResources.push(value); return; } return value.resume(); },
  } });
  try {
    await gate.initialize(); await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(() => { const worker = new Worker('/worker.js'); worker.onmessage = () => { window.workerReady = true; }; });
    for (let i = 0; !held && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert(held, JSON.stringify({ observed, scripts, failed })); assert.equal(scripts, 0); await new Promise(resolve => setTimeout(resolve, 2300));
    assert.equal(failed, undefined); assert.equal(gate.available, true); assert.equal(held.isCurrent(), true); assert.equal(scripts, 0);
    authorizedResources = true; for (const resource of heldResources) if (resource.isCurrent()) await resource.resume();
    await page.waitForFunction(() => window.workerReady === true); assert.equal(scripts, 1); assert.equal(failed, undefined);

  } finally {
    await gate.close(); await browser.close();

  }
});

test('a cross-process iframe first document remains held beyond2000ms without renderer metadata dependency', { timeout: 12000 }, async t => {
  let frames = 0, held, failed;
  const server = http.createServer((request, response) => {
    if (request.url === '/frame') frames++;
    response.end('<title>Frame hold fixture</title>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    return closed;
  });
  const browser = await chromium.launch({ headless: true, chromiumSandbox: true }), context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage();
  const gate = new BrowserRequestPolicy({ browser, context, page, onFailure: error => { failed = error?.code ?? 'FAILED'; }, policy: {
    request: value => { if (value.kind === 'DOCUMENT' && value.navigation === 'FRAME') { held = value; return; } return value.resume(); },
  } });
  try {
    await gate.initialize(); await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(url => { const frame = document.createElement('iframe'); frame.onload = () => { window.frameLoaded = true; }; frame.src = url; document.body.append(frame); },
      `http://localhost:${server.address().port}/frame`);
    for (let i = 0; !held && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert(held); assert.equal(frames, 0); await new Promise(resolve => setTimeout(resolve, 2300));
    assert.equal(frames, 0); assert.equal(failed, undefined); assert.equal(gate.available, true); assert.equal(held.isCurrent(), true);
    await held.resume(); await page.waitForFunction(() => window.frameLoaded === true); assert.equal(frames, 1); assert.equal(failed, undefined);

  } finally {
    await gate.close(); await browser.close();

  }
});
