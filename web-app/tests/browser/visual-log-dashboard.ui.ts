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
import { prepareVisualPage, settleVisualPage } from './visual-page';
import { inspectGeometry } from './visual-geometry';

for (const [locale, width] of [
  ['en-US', 1331],
  ['zh-CN', 390]
] as const) {
  test(
    'hands a historical log search to the dashboard and returns to the same scope at ' + width + 'px',
    async ({ page }) => {
      const zh = locale === 'zh-CN';
      const missing = await prepareVisualPage(page, 'explore-logs', locale);
      await page.setViewportSize({ width, height: 901 });
      const scope = {
        signal: 'logs',
        timeRange: 'last-30m',
        start: '1796637600000',
        end: '1796639400000',
        timeZone: 'UTC',
        searchSyntax: 'structured-v1',
        serviceName: 'checkout'
      };
      const writes: string[] = [];
      page.on('request', request => {
        if (new URL(request.url()).pathname.startsWith('/api/signal/dashboard') && request.method() !== 'GET')
          writes.push(request.method());
      });
      await page.goto('/explore?' + new URLSearchParams(scope).toString());
      const records = page.locator('[data-log-index]');
      await expect(records.first()).toBeVisible();
      const add = page.getByRole('button', { name: zh ? '添加到仪表盘' : 'Add to dashboard', exact: true });
      await expect(add).toBeEnabled();
      await settleVisualPage(page);
      expect((await inspectGeometry(page)).issues).toEqual([]);
      await add.press('Enter');
      await expect(
        page.getByRole('heading', { name: zh ? '为此面板选择仪表盘' : 'Choose a dashboard for this panel', level: 3 })
      ).toBeVisible();
      const link = page.getByRole('link', { name: zh ? '返回来源查询' : 'Return to source query' });
      await expect(link).toBeVisible();
      await link.press('Enter');
      await expect(records.first()).toBeVisible();
      expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject(scope);
      await expect(add).toBeEnabled();
      expect(writes).toEqual([]);
      expect([...missing]).toEqual([]);
    }
  );
}
