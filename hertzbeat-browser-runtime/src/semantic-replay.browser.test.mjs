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
import { createServer } from 'node:http';
import { browserLaunchOptions } from './browser-launch.mjs';
import { replaySemanticStep } from './semantic-replay.mjs';

const click = { type: 'tap', target: 'Later', locator: { kind: 'role', role: 'button', name: 'Later' } };
async function fixture(action) {
  let visits = 0;
  const server = createServer((_request, response) => {
    visits++; response.setHeader('Content-Type', 'text/html'); response.setHeader('Cache-Control', 'no-store');
    response.end('<h1>Original document</h1>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch(browserLaunchOptions());
  try {
    const page = await browser.newPage(); const url = `http://127.0.0.1:${server.address().port}/`;
    await page.goto(url); await action({ page, url, visits: () => visits });
  } finally {
    await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
}

test('semantic replay waits for a later target within the original budget', async () => {
  await fixture(async ({ page, url }) => {
    await page.evaluate(() => setTimeout(() => {
      const button = document.createElement('button'); button.textContent = 'Later';
      button.onclick = () => { document.querySelector('h1').textContent = 'Clicked once'; }; document.body.append(button);
    }, 100));
    await replaySemanticStep(page, click, url, 1000);
    assert.equal(await page.locator('h1').innerText(), 'Clicked once');
  });
});

test('an explicit same-address navigation reloads the document and resets its local state', async () => {
  await fixture(async ({ page, url, visits }) => {
    await page.evaluate(() => { document.querySelector('h1').textContent = 'Mutated'; window.transientFixture = true; });
    const before = visits();
    await replaySemanticStep(page, { type: 'navigate', target: '/' }, url, 1000);
    assert(visits() > before, 'explicit navigation must make another document request');
    assert.equal(await page.locator('h1').innerText(), 'Original document');
    assert.equal(await page.evaluate(() => window.transientFixture), undefined);
  });
});

test('ambiguous semantic targets are rejected without clicking any matching control', async () => {
  await fixture(async ({ page, url }) => {
    await page.evaluate(() => {
      window.clickedFixture = 0;
      for (let index = 0; index < 2; index++) {
        const button = document.createElement('button'); button.textContent = 'Later';
        button.onclick = () => { window.clickedFixture++; }; document.body.append(button);
      }
    });
    await assert.rejects(replaySemanticStep(page, click, url, 300));
    assert.equal(await page.evaluate(() => window.clickedFixture), 0);
  });
});

test('waiting and actionability share one semantic action timeout', async () => {
  await fixture(async ({ page, url }) => {
    await page.evaluate(() => setTimeout(() => {
      const button = document.createElement('button'); button.textContent = 'Later'; button.disabled = true;
      document.body.append(button);
    }, 140));
    const started = performance.now();
    await assert.rejects(replaySemanticStep(page, click, url, 250));
    const elapsed = performance.now() - started;
    assert(elapsed >= 220 && elapsed < 360, 'target waiting must consume the original click budget');
    assert.equal(await page.getByRole('button', { name: 'Later', exact: true }).count(), 1);
  });
});

test('closing the native page interrupts target waiting instead of waiting out its budget', async () => {
  await fixture(async ({ page, url }) => {
    const started = performance.now();
    const failed = assert.rejects(replaySemanticStep(page, click, url, 5000));
    await page.close(); await failed;
    assert(performance.now() - started < 500);
  });
});

test('a late target is classified before ordinary input is filled', async () => {
  await fixture(async ({ page, url }) => {
    await page.evaluate(() => setTimeout(() => {
      const input = document.createElement('input'); input.type = 'password'; input.setAttribute('aria-label', 'Search');
      document.body.append(input);
    }, 70));
    await assert.rejects(replaySemanticStep(page,
      { type: 'input', target: 'Search', value: 'ordinary fixture', locator: { kind: 'label', name: 'Search' } }, url, 500));
    assert.equal(await page.getByLabel('Search').inputValue(), '');
  });
});

test('dragdrop rejects a destination in another origin before starting the drag', async () => {
  const foreign = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html'); response.end('<button>Destination</button>');
  });
  await new Promise(resolve => foreign.listen(0, '127.0.0.1', resolve));
  try {
    await fixture(async ({ page, url }) => {
      await page.evaluate(foreignUrl => {
        window.dragStarted = 0;
        const source = document.createElement('button'); source.textContent = 'Source'; source.draggable = true;
        source.ondragstart = () => { window.dragStarted++; }; document.body.append(source);
        const frame = document.createElement('iframe'); frame.title = 'Foreign frame'; frame.src = foreignUrl; document.body.append(frame);
      }, `http://127.0.0.1:${foreign.address().port}/`);
      await page.frameLocator('iframe').getByRole('button', { name: 'Destination' }).waitFor();
      await assert.rejects(replaySemanticStep(page, { type: 'dragdrop', target: 'Source',
        locator: { kind: 'role', role: 'button', name: 'Source' },
        destination: { kind: 'role', role: 'button', name: 'Destination', frames: [{ kind: 'title', name: 'Foreign frame' }] } }, url, 1000),
      /^Error: semantic_action_unsupported$/);
      assert.equal(await page.evaluate(() => window.dragStarted), 0);
    });
  } finally { foreign.closeAllConnections(); await new Promise(resolve => foreign.close(resolve)); }
});

for (const destination of ['arrived', 'wrong']) test(`key replay verifies its recorded navigation when the page goes to ${destination}`, async () => {
  await fixture(async ({ page, url }) => {
    await page.evaluate(destination => {
      const input = document.createElement('input'); input.setAttribute('aria-label', 'Search');
      input.onkeydown = event => { if (event.key === 'Enter') setTimeout(() => { location.href = `/${destination}`; }, 100); };
      document.body.append(input);
    }, destination);
    const action = replaySemanticStep(page, { type: 'key', target: 'Search', key: 'Enter', navigation: '/arrived',
      locator: { kind: 'label', name: 'Search' } }, url, 700);
    if (destination === 'wrong') await assert.rejects(action);
    else { await action; assert.equal(page.url(), new URL('/arrived', url).href); }
  });
});
