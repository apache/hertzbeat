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
import { routeMetricFrames, routeMetricLabels, routeMetricInventory } from './production-metric-chart-fixture';
import { observeCanvasClock, rect } from './visual-interactions';
import { prepareVisualPage, settleVisualPage } from './visual-page';

for (const [locale, width] of [
  ['en-US', 1331],
  ['zh-CN', 390]
] as const) {
  test('expands the current metric plot and copies its applied time window at ' + String(width), async ({ page }) => {
    const zh = locale === 'zh-CN';
    await page.setViewportSize({ width, height: 901 });
    const missing = await prepareVisualPage(page, 'explore-metrics', locale, 'default', { nativeDate: true });
    await observeCanvasClock(page);
    const { start, end, metric } = await routeMetricFrames(page, false, 'm');
    await routeMetricInventory(page, [metric]);
    await routeMetricLabels(page);
    const copied: string[] = [];
    await page.exposeFunction('capturePlotLink', (text: string) => copied.push(text));
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: (text: string) =>
            (window as Window & { capturePlotLink?: (s: string) => Promise<number> }).capturePlotLink?.(text)
        }
      })
    );
    let reads = 0;
    page.on('request', req => {
      if (new URL(req.url()).pathname.endsWith('/metrics/console')) reads++;
    });
    const params = new URLSearchParams({
      signal: 'metrics',
      query: metric,
      groupBy: 'station',
      start: String(start),
      end: String(end),
      timeZone: 'Asia/Seoul'
    });
    await page.goto('/explore?' + params.toString());
    const plot = page.locator('[data-metric-plot] canvas').first();
    await expect(plot).toBeVisible();
    await expect(plot).toHaveAttribute('data-axis-clock', /^00:0[67]:/);
    const panel = page.locator('[data-metric-plot]');
    const before = await rect(plot);
    const canvas = await plot.elementHandle();
    const address = page.url();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const expand = button(zh ? '放大图表' : 'Expand chart');
    const restore = button(zh ? '还原图表' : 'Restore chart size');
    const share = button(zh ? '复制含时间范围的图表链接' : 'Copy chart link with time range');
    await expect(expand).toHaveAttribute('aria-controls', String(await panel.getAttribute('id')));
    await expand.press('Enter');
    await expect(restore).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(async () => (await rect(plot)).height).toBeGreaterThan(before.height + 40);
    if (!zh) await expect.poll(async () => (await rect(plot)).width).toBeGreaterThan(before.width + 100);
    expect(await plot.evaluate((el, original) => el === original, canvas)).toBe(true);
    await expect(plot).toHaveAttribute('data-axis-clock', /^00:0[67]:/);
    await share.press('Space');
    await expect.poll(() => copied.length).toBe(1);
    const link = new URL(copied.at(0) ?? '');
    expect(link.origin).toBe(new URL(address).origin);
    expect(link.pathname).toBe('/explore');
    for (const [key, value] of params) expect(link.searchParams.get(key)).toBe(value);
    expect(link.searchParams.has('autoRefreshMs')).toBe(false);
    await panel.press('Escape');
    await expect(expand).toBeFocused();
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await settleVisualPage(page);
    await expect.poll(async () => Math.abs((await rect(plot)).height - before.height)).toBeLessThanOrEqual(1);
    await expect.poll(async () => Math.abs((await rect(plot)).width - before.width)).toBeLessThanOrEqual(1);
    expect(await plot.evaluate((el, original) => el === original, canvas)).toBe(true);
    await expect(page).toHaveURL(address);
    expect(reads).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    expect([...missing]).toEqual([]);
  });
}
