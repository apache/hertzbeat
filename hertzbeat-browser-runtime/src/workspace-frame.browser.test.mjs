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
import { WorkspaceFrame } from './workspace-frame.mjs';

async function dimensions(page, image) {
  return page.evaluate(async encoded => {
    const bitmap = new Image();
    bitmap.src = `data:image/jpeg;base64,${encoded}`;
    await bitmap.decode();
    return { width: bitmap.naturalWidth, height: bitmap.naturalHeight };
  }, image);
}

for (const scale of [1, 2]) test(`headed native frames retain the page and CSS geometry at device scale ${scale}`, {
  timeout: 20000,
}, async t => {
  const browser = await chromium.launch({ ...browserLaunchOptions(), headless: false,
    args: ['--window-size=1000,700', `--force-device-scale-factor=${scale}`] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: null, serviceWorkers: 'block' });
  await context.route('http://127.0.0.1/fixture', route => route.fulfill({ contentType: 'text/html', body:
    '<label>Search<input aria-label="Search"></label><button id="continue">Continue</button>'
      + '<button style="position:absolute;top:10000px">Offscreen</button>' }));
  await context.addCookies([{ name: 'continuity', value: 'synthetic', url: 'http://127.0.0.1/' }]);
  const page = await context.newPage();
  await page.goto('http://127.0.0.1/fixture');
  await page.evaluate(() => { window.fixtureMarker = 'same-native-page'; });
  const expected = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const dpr = await page.evaluate(() => devicePixelRatio);
  assert.equal(dpr, scale);
  const pixels = { width: Math.round(expected.width * dpr), height: Math.round(expected.height * dpr) };
  const cookies = await context.cookies();
  assert.equal(page.viewportSize(), null);
  const workspace = new WorkspaceFrame();
  try {
    const frame = await workspace.capture(page);
    assert.deepEqual({ width: frame.width, height: frame.height }, expected);
    assert.deepEqual(await dimensions(page, frame.image), pixels);
    assert.deepEqual(Buffer.from(frame.image, 'base64'), await page.screenshot({ type: 'jpeg', quality: 45, timeout: 3000, animations: 'disabled' }));
    assert.deepEqual(frame.buttons.map(button => button.target), ['Continue']);
    assert.deepEqual(frame.inputs.map(input => input.label), ['Search']);
    const box = await page.getByRole('button', { name: 'Continue', exact: true }).boundingBox();
    assert.deepEqual(frame.buttons[0], { target: 'Continue', ...box });
    assert.equal(await (await workspace.target(page, frame.id, 'Continue')).getAttribute('id'), 'continue');
    assert.equal(page.viewportSize(), null);
    assert.equal(page.context(), context);
    assert.deepEqual(context.pages(), [page]);
    assert.equal(await page.evaluate(() => window.fixtureMarker), 'same-native-page');
    assert.deepEqual(await context.cookies(), cookies);

    for (const content of [
      '<input type="password" value="synthetic"><input aria-label="Search"><button>Continue</button>',
      '<iframe srcdoc="<input autocomplete=one-time-code>"></iframe><button>Continue</button>',
    ]) {
      await page.setContent(content);
      await assert.rejects(workspace.assertSafe(page), /WORKSPACE_SENSITIVE/);
      const passive = await workspace.capture(page);
      assert.deepEqual(passive.buttons, []);
      assert.deepEqual(passive.inputs, []);
      assert.deepEqual(await dimensions(page, passive.image), pixels);
      await assert.rejects(workspace.target(page, passive.id, 'Continue'), /WORKSPACE_STALE_FRAME/);
    }
    await page.setContent('<input aria-label="Search"><button>Continue</button>');
    const passive = await workspace.capture(page, false);
    assert.deepEqual(passive.buttons, []);
    assert.deepEqual(passive.inputs, []);
  } finally { await workspace.clear(); }
});

test('native geometry lookup is bounded and rejects untrusted or out of range dimensions', { timeout: 5000 }, async () => {
  const workspace = new WorkspaceFrame();
  for (const geometry of [null, {}, { width: '1280', height: 720 }, { width: 0, height: 720 },
    { width: 1280, height: 4097 }, { width: 1280.5, height: 720 }, { width: Infinity, height: 720 }]) {
    let captured = false;
    await assert.rejects(workspace.capture({ viewportSize: () => null, evaluate: async () => geometry,
      screenshot: async () => { captured = true; return Buffer.from('synthetic'); } }, false), /WORKSPACE_FRAME_UNAVAILABLE/);
    assert.equal(captured, false);
  }
  const started = Date.now();
  await assert.rejects(workspace.capture({ viewportSize: () => null, evaluate: () => new Promise(() => {}) }, false), /WORKSPACE_FRAME_UNAVAILABLE/);
  assert(Date.now() - started < 3000, 'an unresponsive renderer cannot hold the frame request indefinitely');
});

test('configured viewport and screenshot byte bounds retain their existing contract', async () => {
  const workspace = new WorkspaceFrame();
  let requested;
  const page = { frames: () => [], viewportSize: () => ({ width: 1280, height: 720 }), screenshot: async options => {
    requested = options; return Buffer.alloc(300001);
  } };
  await assert.rejects(workspace.capture(page, false), /WORKSPACE_FRAME_UNAVAILABLE/);
  assert.equal(requested.type, 'jpeg');
  assert.equal(requested.quality, 45);
  assert.equal(requested.timeout, 3000);
  assert.equal(requested.animations, 'disabled');
  let captured = false;
  await assert.rejects(workspace.capture({ viewportSize: () => ({ width: 4097, height: 720 }),
    screenshot: async () => { captured = true; return Buffer.from('synthetic'); } }, false), /WORKSPACE_FRAME_UNAVAILABLE/);
  assert.equal(captured, false);
});
