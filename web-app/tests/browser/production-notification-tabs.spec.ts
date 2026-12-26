/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { expect, test, type Page } from '@playwright/test';
import { installBackendContract, readLiveLogSseState } from './production-browser-support';

const server = 'http://127.0.0.1:' + (process.env.HERTZBEAT_SMOKE_SSE_PORT ?? '4290');
const preview = 'http://127.0.0.1:' + (process.env.HERTZBEAT_SMOKE_PORT ?? '4289');
test.skip(({ baseURL }) => baseURL !== preview, 'Requires the loopback preview and stream fixture');

for (const coordination of ['web-locks', 'channel-only'] as const) {
  test(
    'alert and three signal tabs share two notification streams and replace a closed owner (' + coordination + ')',
    async ({ page, context }) => {
      test.setTimeout(60000);
      if (coordination === 'channel-only') {
        await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
      }
      const subscriptions = { alert: 0, manager: 0 };
      const streams = async () => ({ ...subscriptions, active: (await readLiveLogSseState()).active });
      async function open(tab: Page, path: string) {
        await installBackendContract(tab, { authenticated: true, setupComplete: true });
        // Keep both native EventSources open against the same idle fixture. No payload is shared.
        for (const topic of ['alert', 'manager'] as const) {
          await tab.route('**/api/' + topic + '/sse/subscribe', route => {
            subscriptions[topic]++;
            return route.continue({ url: server + '/api/logs/sse/subscribe?topic=' + topic });
          });
        }
        await tab.goto(path);
        await expect(tab.getByRole('main')).toBeVisible();
      }
      await open(page, '/alerts');
      await expect.poll(streams).toEqual({ alert: 1, manager: 1, active: 2 });
      const peers = await Promise.all(
        ['logs', 'metrics', 'traces'].map(async signal => {
          const peer = await context.newPage();
          await open(peer, '/explore?signal=' + signal + '&start=1000&end=2000');
          await expect(peer.getByRole('button', { name: 'Time range', exact: true })).toBeVisible();
          return peer;
        })
      );
      await expect.poll(streams).toEqual({ alert: 1, manager: 1, active: 2 });
      await page.close();
      await expect.poll(streams).toEqual({ alert: 2, manager: 2, active: 2 });
      await Promise.all(peers.map(peer => peer.close()));
      await expect.poll(async () => (await readLiveLogSseState()).active).toBe(0);
    }
  );
}
