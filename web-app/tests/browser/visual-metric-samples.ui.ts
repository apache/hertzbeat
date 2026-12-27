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
import { routeMetricFrames, routeMetricLabels } from './production-metric-chart-fixture';
import { prepareVisualPage } from './visual-page';

test('paginates locally and keeps samples attached to columns after keyboard edits and reload', async ({ page }) => {
  const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
  const { start, end, metric } = await routeMetricFrames(page, true, 'm');
  await routeMetricLabels(page);
  const params = new URLSearchParams({
    signal: 'metrics',
    query: metric,
    groupBy: 'service_name',
    start: String(start),
    end: String(end),
    timeZone: 'Asia/Seoul',
    metricView: JSON.stringify({ mode: 'table', hidden: [] })
  });
  let queries = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/metrics/console')) queries++;
  });
  await page.goto('/explore?' + params.toString());
  const table = page.getByRole('table', { name: 'Samples' });
  const rows = table.locator('tbody tr');
  await expect(rows).toHaveCount(100);
  const initial = queries;
  expect(initial).toBeGreaterThan(0);
  const next = page.getByRole('button', { name: 'Next page', exact: true });
  await next.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.first().locator('time')).toHaveAttribute('datetime', new Date(start).toISOString());
  await expect(next).toBeDisabled();
  await page.getByRole('button', { name: 'Previous page', exact: true }).press('Space');
  await expect(rows).toHaveCount(100);
  const time = table.locator('[data-column-id="time"]');
  await time.locator('[data-column-drag]').press('ArrowRight');
  await expect(table.locator('th').nth(1)).toHaveAttribute('data-column-id', 'time');
  await expect(rows.first().locator('td').nth(1).locator('time')).toHaveAttribute(
    'datetime',
    new Date(end).toISOString()
  );
  const width = await time.evaluate(node => node.getBoundingClientRect().width);
  await time.locator('[data-column-resize]').press('ArrowRight');
  await expect.poll(() => time.evaluate(node => node.getBoundingClientRect().width)).toBeGreaterThan(width);
  const saved = await time.evaluate(node => node.getBoundingClientRect().width);
  expect(queries).toEqual(initial);
  await page.reload();
  await expect(table.locator('th').nth(1)).toHaveAttribute('data-column-id', 'time');
  await expect.poll(() => time.evaluate(node => node.getBoundingClientRect().width)).toBeCloseTo(saved, 0);
  for (const width of [320, 390, 1331]) {
    await page.setViewportSize({ width, height: 760 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    await expect
      .poll(() =>
        table.evaluate(
          node =>
            node.parentElement!.clientHeight -
            node.querySelector('thead')!.clientHeight -
            node.querySelector('tbody tr')!.clientHeight
        )
      )
      .toBeGreaterThanOrEqual(0);
    await expect
      .poll(() => page.locator('[data-metric-plot]').evaluate(node => node.scrollHeight - node.clientHeight))
      .toBeLessThanOrEqual(1);
  }
  expect([...missing]).toEqual([]);
});

test('keeps the chart summary separate from data rows and preserves keyboard changes without requerying', async ({
  page
}) => {
  const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
  const { start, end, metric } = await routeMetricFrames(page, false, 'm', undefined, 'harbor');
  await routeMetricLabels(page);
  let queries = 0;
  page.on('request', req => {
    if (new URL(req.url()).pathname.endsWith('/metrics/console')) queries++;
  });
  const params = new URLSearchParams({
    signal: 'metrics',
    query: metric,
    groupBy: 'station',
    start: String(start),
    end: String(end)
  });
  await page.goto('/explore?' + params.toString());
  const toggle = page.getByRole('button', { name: /Sample summary/u });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const requested = queries;
  expect(requested).toBeGreaterThan(0);
  await toggle.press('Space');
  const summary = page.getByRole('table', { name: 'Sample summary' });
  const first = summary.locator('tbody tr').first();
  await expect(first.locator('td')).toHaveText(['2.5', '3.5', '3.5', '3', '2']);
  await summary.locator('[data-column-id="mean"] [data-column-drag]').press('ArrowLeft');
  await expect(summary.locator('thead th').nth(3)).toHaveAttribute('data-column-id', 'mean');
  await expect(first.locator('td').nth(2)).toHaveText('3');
  const trend = page.getByRole('img', { name: 'Metric trend' });
  const plot = trend.locator('canvas').first();
  await expect(plot).toBeVisible();
  const canvas = await plot.elementHandle();
  if (!canvas) throw new Error('The metric trend was removed before the tab change');
  const originalSize = await canvas.evaluate(el => [el.clientWidth, el.clientHeight]);
  await page.getByRole('tab', { name: 'Data', exact: true }).click();
  await expect(trend).toHaveCount(0);
  expect(await canvas.evaluate(el => el.isConnected && Boolean(el.closest('[aria-hidden=true][inert]')))).toBe(true);
  expect(await canvas.evaluate(el => [el.clientWidth, el.clientHeight])).toEqual(originalSize);
  await expect(toggle).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Samples' }).locator('tbody tr')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Chart', exact: true }).click();
  await expect(plot).toBeVisible();
  expect(await plot.evaluate((el, previous) => el === previous, canvas)).toBe(true);
  expect(await plot.evaluate(el => Boolean(el.closest('[inert]')))).toBe(false);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(summary.locator('thead th').nth(3)).toHaveAttribute('data-column-id', 'mean');
  await page.setViewportSize({ width: 390, height: 901 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await toggle.press('Enter');
  await expect(toggle).toBeFocused();
  await expect(summary).toHaveCount(0);
  expect(queries).toBe(requested);
  expect([...missing]).toEqual([]);
});

for (const [locale, width] of [
  ['en-US', 1331],
  ['zh-CN', 390]
] as const) {
  test(
    'shows the returned counter window and rate unit in the chart and samples at ' + String(width),
    async ({ page }) => {
      const zh = locale === 'zh-CN';
      await page.setViewportSize({ width, height: 901 });
      const missing = await prepareVisualPage(page, 'explore-metrics', locale);
      const { start, end, metric } = await routeMetricFrames(
        page,
        false,
        '{transaction}/s',
        undefined,
        undefined,
        'rate'
      );
      await routeMetricLabels(page);
      const params = new URLSearchParams({
        signal: 'metrics',
        query: metric,
        groupBy: 'station',
        start: String(start),
        end: String(end),
        temporalAggregation: 'rate'
      });
      await page.goto('/explore?' + params.toString());
      const unit = zh ? '笔/秒' : 'transactions/s';
      const rate = zh ? '每秒速率（5 分钟回看）' : 'Per second over 5 minutes';
      const label = page.getByText(rate + ' · ' + unit, { exact: true });
      await expect(label).toBeVisible();
      await page.getByRole('tab', { name: zh ? '数据' : 'Data', exact: true }).press('Enter');
      const table = page.getByRole('table', { name: zh ? '样本数' : 'Samples', exact: true });
      await expect(table.locator('tbody tr')).toHaveCount(2);
      await expect(table.getByText(unit, { exact: true })).toHaveCount(2);
      await expect(table).toContainText('2.5');
      await expect(label).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      expect([...missing]).toEqual([]);
    }
  );
}
