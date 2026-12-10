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

for (const type of ['drag', 'dragdrop']) {
  test(`origin-aware ${type} rejects before pointer dispatch can navigate to a foreign document`, async () => {
    let wrongPresses = 0;
    const markup = '<button style="width:200px;height:100px" onmousedown="fetch(\'/pressed\')">Source</button><button>Destination</button>';
    const source = createServer((request, response) => response.end(markup));
    const foreign = createServer((request, response) => {
      if (request.url === '/pressed') wrongPresses++;
      response.end(markup);
    });
    let browser;
    try {
      await Promise.all([source, foreign].map(server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve))));
      const origin = `http://127.0.0.1:${source.address().port}`;
      const destination = `http://127.0.0.1:${foreign.address().port}`;
      browser = await chromium.launch(browserLaunchOptions());
      const page = await browser.newPage();
      await page.goto(origin);
      const down = page.mouse.down.bind(page.mouse);
      let pointerDispatches = 0;
      page.mouse.down = async (...args) => {
        pointerDispatches++;
        // Navigation between a handle check and coordinate dispatch must not
        // receive the original document's recorded pointer action.
        await page.goto(destination);
        return down(...args);
      };
      const step = { type, target: 'Source', locator: { kind: 'role', role: 'button', name: 'Source' }, sourceOrigin: origin,
        ...(type === 'drag' ? { dx: 20, dy: 10 } : { destination: { kind: 'role', role: 'button', name: 'Destination' } }) };
      await assert.rejects(replaySemanticStep(page, step, origin, 3000), /semantic_action_unsupported/);
      assert.equal(pointerDispatches, 0);
      assert.equal(wrongPresses, 0);
      assert.equal(new URL(page.url()).origin, origin);
    } finally {
      await browser?.close();
      for (const server of [source, foreign]) server.closeAllConnections();
      await Promise.all([source, foreign].map(server => new Promise(resolve => server.close(resolve))));
    }
  });
}
