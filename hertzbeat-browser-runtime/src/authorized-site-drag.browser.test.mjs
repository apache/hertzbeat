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
import { replaySemanticStep } from './semantic-replay.mjs';

test('source-tagged coordinate drag dispatches trusted mouse events on the original main document', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<div id="item" style="position:absolute;left:20px;top:20px;width:40px;height:40px;background:red">Item</div>
<script>let held=false;window.observed={down:0,up:0,moves:0,allTrusted:true};
document.addEventListener('mousedown',e=>{held=true;observed.down++;observed.allTrusted&&=e.isTrusted;});
document.addEventListener('mousemove',e=>{if(held){observed.moves++;observed.allTrusted&&=e.isTrusted;document.querySelector('#item').style.left=(e.clientX-20)+'px';}});
document.addEventListener('mouseup',e=>{held=false;observed.up++;observed.allTrusted&&=e.isTrusted;});</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch(browserLaunchOptions());
    const page = await browser.newPage();
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(origin);
    await replaySemanticStep(page, { type: 'drag', target: 'item', locator: { kind: 'id', name: 'item' },
      sourceOrigin: origin, dx: 80, dy: 0 }, origin, 5000, { replayProfile: 'authorized-site-v1' });
    assert.deepEqual(await page.evaluate(() => observed), { down: 1, up: 1, moves: 8, allTrusted: true });
    assert.equal(await page.locator('#item').evaluate(el => el.style.left), '100px');
  } finally {
    try { await browser?.close(); }
    finally { await new Promise(resolve => server.close(resolve)); }
  }
});

for (const event of ['mousedown', 'mousemove']) test(`navigation during ${event} fails closed without a repeated release`, async () => {
  const events = [];
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    if (request.url === '/next') { response.end('<p>Next document</p>'); return; }
    response.end(`<div id="item" style="position:absolute;left:20px;top:20px;width:40px;height:40px">Item</div>
<script>let held=false;document.addEventListener('mousedown',()=>{held=true;${event === 'mousedown' ? "location.href='/next';" : ''}});
document.addEventListener('mousemove',()=>{if(held){${event === 'mousemove' ? "location.href='/next';" : ''}}});</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch(browserLaunchOptions());
    const page = await browser.newPage();
    await page.exposeBinding('recordEvent', (_source, event) => events.push(event));
    await page.addInitScript(() => {
      for (const kind of ['mousedown', 'mouseup']) document.addEventListener(kind, () => { void window.recordEvent(kind); }, true);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(origin);
    let navigated = false, movesAfterNavigation = 0, releases = 0;
    page.on('framenavigated', () => { navigated = true; });
    const move = page.mouse.move.bind(page.mouse), up = page.mouse.up.bind(page.mouse);
    page.mouse.move = async (...args) => { if (navigated) movesAfterNavigation++; return move(...args); };
    page.mouse.up = async (...args) => { releases++; return up(...args); };
    let failure;
    try {
      await replaySemanticStep(page, { type: 'drag', target: 'item', locator: { kind: 'id', name: 'item' },
        sourceOrigin: origin, dx: 80, dy: 0 }, origin, 5000, { replayProfile: 'authorized-site-v1' });
    } catch (error) { failure = error; }
    assert.equal(failure?.code, 'SEMANTIC_ACTION_UNCERTAIN');
    assert.equal(failure?.skipEvidence, true);
    assert.equal(page.isClosed(), true);
    assert.ok(events.filter(value => value === 'mouseup').length <= 1);
    assert.ok(releases <= 1);
    assert.equal(movesAfterNavigation, 0);
    // Explicit negative probe: a closed page cannot produce a fallback screenshot.
    await assert.rejects(page.screenshot(), /closed/i);
  } finally {
    try { await browser?.close(); }
    finally { await new Promise(resolve => server.close(resolve)); }
  }
});

for (const position of ['endpoint', 'intermediate']) test(`sensitive ${position} cannot receive a drag movement`, async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    // A separate password control must not make the source itself part of a sensitive form.
    const left = position === 'endpoint' ? 115 : 65;
    response.end(`<div id="item" style="position:absolute;left:20px;top:20px;width:40px;height:40px">Item</div>
<input id="secret" type="password" style="position:absolute;left:${left}px;top:30px;width:10px;height:20px;padding:0;border:0">
<script>window.seen={down:0,up:0,secretMove:0};document.addEventListener('mousedown',()=>seen.down++);document.addEventListener('mouseup',()=>seen.up++);document.querySelector('#secret').addEventListener('mousemove',()=>seen.secretMove++);</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch(browserLaunchOptions());
    const page = await browser.newPage();
    const observed = [];
    await page.exposeBinding('observeMove', (_source, kind) => observed.push(kind));
    await page.addInitScript(() => document.addEventListener('mousemove', event => {
      if (event.target?.id === 'secret') void window.observeMove('secret');
    }, true));
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(origin);
    let failure;
    try {
      await replaySemanticStep(page, { type: 'drag', target: 'item', locator: { kind: 'id', name: 'item' },
        sourceOrigin: origin, dx: 80, dy: 0 }, origin, 5000, { replayProfile: 'authorized-site-v1' });
    } catch (error) { failure = error; }
    assert.ok(failure);
    assert.deepEqual(observed, []);
    if (position === 'endpoint') {
      assert.equal(failure.message, 'semantic_action_unsupported');
      assert.equal(page.isClosed(), false);
      assert.deepEqual(await page.evaluate(() => seen), { down: 0, up: 0, secretMove: 0 });
    } else {
      assert.equal(failure.code, 'SEMANTIC_ACTION_UNCERTAIN');
      assert.equal(failure.skipEvidence, true);
      assert.equal(page.isClosed(), true);
      await assert.rejects(page.screenshot(), /closed/i);
    }
  } finally {
    try { await browser?.close(); }
    finally { await new Promise(resolve => server.close(resolve)); }
  }
});
