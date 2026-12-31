/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { expect, test } from '@playwright/test';
import { prepareVisualPage, readyVisualPage } from './visual-page';

for (const fixed of [false, true]) {
  test(
    'leaving a live stream uses one ' + (fixed ? 'fixed' : 'fresh relative') + ' history query, including on Forward',
    async ({ page }) => {
      await prepareVisualPage(page, 'explore-logs', 'en-US');
      const end = Date.parse('2026-12-07T10:30:00Z');
      const duration = 30 * 60_000;
      const params = new URLSearchParams({
        signal: 'logs',
        mode: 'live',
        timeRange: 'last-30m',
        searchSyntax: 'structured-v1',
        query: 'service:"checkout"'
      });
      if (fixed) {
        params.set('start', String(end - duration));
        params.set('end', String(end));
      }
      const requests: URLSearchParams[] = [];
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.pathname === '/api/logs/list') requests.push(url.searchParams);
      });
      await page.goto('/explore?' + params.toString());
      const history = page.getByRole('radio', { name: 'History', exact: true });
      await expect(history).not.toBeChecked();
      await expect(history).toBeAttached();
      const checkWindow = async (now: number, count: number) => {
        await expect(history).toBeChecked();
        await readyVisualPage(page, 'explore-logs');
        const to = fixed ? end : now;
        expect(requests).toHaveLength(count);
        expect(Object.fromEntries(requests.at(-1)!)).toMatchObject({
          start: String(to - duration),
          end: String(to),
          search: 'service:"checkout"',
          searchSyntax: 'structured-v1'
        });
      };
      expect(requests).toHaveLength(0);
      await page.clock.setFixedTime(new Date(end + 300_000));
      await history.press('Space');
      await checkWindow(end + 300_000, 1);
      await page.goBack();
      await expect(history).not.toBeChecked();
      await page.clock.setFixedTime(new Date(end + 600_000));
      await page.goForward();
      await checkWindow(end + 600_000, 2);
    }
  );
}
