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
import { capture, evidence, expect, test } from './browser';

type Visit = { url: string; status: number; destination: string };

test(
  'Navigation • open settings and the three service-scoped signals from the installed package',
  { tag: '@route-ownership' },
  async ({ signedIn: page, tag }) => {
    const visits: Visit[] = [];
    async function open(url: string, title: string, defaults?: string) {
      const target = new URL(url, page.url());
      const response = await page.goto(url);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      if (defaults) await expect(page).toHaveURL(new URL(url + defaults, target).href);
      const actual = new URL(page.url());
      expect(actual.origin).toBe(target.origin);
      expect(actual.pathname).toBe(target.pathname);
      target.searchParams.forEach((value, key) => expect(actual.searchParams.getAll(key)).toEqual([value]));
      visits.push({ url, status: response!.status(), destination: actual.pathname + actual.search + actual.hash });
    }
    await test.step('Load the wizard and notification settings directly', async () => {
      await open('/observability/integration', 'Connect telemetry');
      for (const tab of ['receivers', 'templates', 'rules']) {
        await open(
          '/settings/notifications/' + tab,
          tab === 'rules' ? 'Notification delivery rules' : 'Notification ' + tab,
          tab === 'templates' ? '?preset=true&pageIndex=0&pageSize=8' : '?pageIndex=0&pageSize=8'
        );
      }
      await capture(page, tag + '-current');
    });
    await test.step('Keep the same service on each signal deep link', async () => {
      for (const title of ['Metrics', 'Logs', 'Traces']) {
        await open('/explore?signal=' + title.toLowerCase() + '&serviceName=' + tag, title);
      }
      await capture(page, tag + '-signals');
    });
    evidence(tag + '-routes', visits);
  }
);
