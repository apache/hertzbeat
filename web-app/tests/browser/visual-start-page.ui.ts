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

import { expect, test } from '@playwright/test';
import { expectReachable, rect, resize } from './visual-interactions';
import { openVisualPage } from './visual-page';

for (const width of [1331, 390]) {
  test(
    'start page refreshes overview and all signal times without claiming a healthy empty trace window at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 901 });
      const windows: { start: number; end: number }[] = [];
      let statusReads = 0;
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.pathname === '/api/monitors' && url.searchParams.get('status') === '2') statusReads++;
      });
      await openVisualPage(page, 'dashboard', 'en-US', 'default', async () => {
        await page.route('**/api/traces/stats/histogram?*', route => {
          const params = new URL(route.request().url()).searchParams;
          const start = Number(params.get('start')),
            end = Number(params.get('end'));
          const window = { start, end, endExclusive: params.get('endExclusive') === 'true' };
          const count = windows.length === 0 ? 0 : 5;
          windows.push({ start, end });
          return route.fulfill({
            json: {
              code: 0,
              msg: null,
              data: {
                state: 'ready',
                window,
                population: 'matched_traces',
                coverage: { mode: 'window', rowLimit: null, scannedRows: null, truncated: false },
                data: {
                  totalCount: count,
                  errorCount: 0,
                  intervalMs: end - start,
                  buckets: [{ ...window, count, errorCount: 0 }]
                }
              }
            }
          });
        });
      });
      const home = page.locator('[data-dashboard-start]');
      const overview = home.getByRole('tab', { name: /Overview$/u });
      const recent = home.getByRole('tab', { name: /Recent$/u });
      const refresh = home.getByRole('button', { name: 'Refresh', exact: true });
      const signals = home.getByRole('region', { name: 'Signal overview' });
      const traces = signals.getByRole('region', { name: 'Traces' });
      await expect(traces.getByText('No traces for this context.')).toBeVisible();
      await expect(traces.getByText('No error traces')).toHaveCount(0);
      await expect(signals.getByText('Last 15 minutes')).toBeVisible();
      expect(windows).toHaveLength(1);
      expect(statusReads).toBe(1);
      await expectReachable(overview);
      await expectReachable(recent);
      await expectReachable(refresh);
      await page.clock.setFixedTime(new Date('2026-12-07T10:30:15Z'));
      await refresh.press('Enter');
      await expect(traces.getByText('No error traces')).toBeVisible();
      await expect(traces.getByText('No traces for this context.')).toHaveCount(0);
      expect(windows).toHaveLength(2);
      expect(windows[1].end - windows[0].end).toBe(15000);
      expect(windows[1].end - windows[1].start).toBe(900000);
      expect(statusReads).toBe(2);
      await recent.press('Enter');
      await expect(recent).toHaveAttribute('aria-selected', 'true');
      await overview.press('Enter');
      await expect(overview).toHaveAttribute('aria-selected', 'true');
      expect((await rect(refresh)).right).toBeLessThanOrEqual(width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
  );
}

for (const locale of ['zh-CN', 'en-US']) {
  test('start tabs and setup actions have distinct hit areas in ' + locale, async ({ page }) => {
    await openVisualPage(page, 'dashboard', locale);
    const home = page.locator('[data-dashboard-start]');
    const nav = home.getByRole('tablist');
    const tabs = nav.getByRole('tab');
    const actions = home.locator('a.ant-btn').filter({ has: page.locator('.anticon-plus, .anticon-link') });
    const refresh = home.getByRole('button', { name: locale === 'zh-CN' ? '刷新' : 'Refresh', exact: true });
    const total = home.getByRole('tabpanel').locator('a[href="/monitors"]').first();
    await expect(total).toHaveText(locale === 'zh-CN' ? '监控 1个' : 'Monitors 1');
    for (const width of [1331, 900, 390]) {
      await resize(page, width);
      await expect(actions).toHaveCount(2);
      const boxes = await Promise.all([nav, refresh, actions.first(), actions.last(), total].map(rect));
      const [bar, reload, create, intake, summary] = boxes;
      expect(summary.y - Math.max(bar.bottom, reload.bottom, create.bottom, intake.bottom)).toBeGreaterThanOrEqual(8);
      expect(Math.abs(reload.center - bar.center)).toBeLessThanOrEqual(1);
      expect(bar.right).toBeLessThanOrEqual(reload.x);
      const widths = await tabs.evaluateAll(ts =>
        ts.map(tab => tab.closest('.ant-tabs-tab')!.getBoundingClientRect().width)
      );
      expect(widths).toHaveLength(2);
      expect(Math.abs(widths[0] - widths[1])).toBeLessThanOrEqual(1);
      if (width === 390) expect(create.y).toBeGreaterThanOrEqual(bar.bottom);
      for (const target of [tabs.first(), tabs.last(), refresh, actions.first(), actions.last(), total])
        await expectReachable(target);
    }
  });
}
