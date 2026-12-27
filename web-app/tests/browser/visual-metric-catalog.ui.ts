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
import { prepareVisualPage } from './visual-page';
import { routeMetricFrames, routeMetricInventory, routeMetricLabels } from './production-metric-chart-fixture';

for (const width of [1331, 390]) {
  test('groups a draft by labels from its selected metric at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
    const { start, end, metric } = await routeMetricFrames(page, false, 'm');
    const longLabel = '订单结算服务跨区域请求来源名称_'.repeat(5);
    await routeMetricLabels(page, ['station', longLabel]);
    await routeMetricInventory(page, [metric]);
    const params = new URLSearchParams({ signal: 'metrics', start: String(start), end: String(end) });
    await page.goto('/explore?' + params.toString());
    const catalog = page.locator('[data-metric-catalog]');
    if (width === 390) await catalog.locator('summary').first().click();
    await catalog.getByRole('button', { name: metric, exact: true }).press('Enter');
    const region = catalog.getByRole('region', { name: 'Group by label' });
    const station = region.getByRole('button', { name: 'station', exact: true });
    const field = page.locator('[data-metric-query-row="a"]').getByRole('combobox', { name: /Group by label/u });
    await expect(station).toBeVisible();
    await station.press('Enter');
    await expect(station).toHaveAttribute('aria-pressed', 'true');
    await expect(field).toHaveValue('station');
    await station.press('Space');
    await expect(field).toHaveValue('');
    await station.press('Enter');
    await expect(field).toHaveValue('station');
    expect(new URL(page.url()).searchParams.has('groupBy')).toBe(false);
    const long = region.getByRole('button', { name: /订单结算服务/u });
    expect(await long.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    const request = page.waitForRequest(req => new URL(req.url()).pathname === '/api/ingestion/otlp/metrics/console');
    await page.getByRole('button', { name: 'Query', exact: true }).press('Enter');
    const sent = new URL((await request).url()).searchParams;
    expect(sent.get('query')).toBe(metric);
    expect(sent.get('groupBy')).toBe('station');
    expect([...missing]).toEqual([]);
  });

  test('reveals selection within the metric list and only hints clipped names at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
    const names = Array.from({ length: 20 }, (_, i) => 'checkout_queue_' + i);
    names[1] = '订单结算服务跨区域请求响应时长与失败次数_'.repeat(5);
    await routeMetricLabels(page);
    await routeMetricInventory(page, names);
    await page.goto('/explore?signal=metrics&timeRange=last-30m');
    const catalog = page.locator('[data-metric-catalog]');
    const list = catalog.getByRole('list');
    if (width === 390) await catalog.locator('summary').first().click();
    const rows = list.getByRole('button');
    await expect(rows).toHaveCount(names.length);
    await page.evaluate(() => document.fonts.ready);
    await rows.first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toBeFocused();
    const tooltip = page.getByRole('tooltip').filter({ hasText: names[1] });
    if (width === 1331) await expect(tooltip).toBeInViewport({ ratio: 1 });
    else {
      const name = rows.nth(1).locator('span').first();
      expect(await name.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      await expect(tooltip).toHaveCount(0);
    }
    await page.keyboard.press('Home');
    await expect(rows.first()).toBeFocused();
    await expect(tooltip).toBeHidden();
    const scroll = () =>
      list.evaluate(el => {
        const out = [];
        for (let parent = el.parentElement; parent; parent = parent.parentElement) out.push(parent.scrollTop);
        return out;
      });
    const origin = await scroll();
    await page.keyboard.press('End');
    await expect(rows.last()).toBeFocused();
    await expect(rows.last()).toHaveAttribute('aria-pressed', 'false');
    expect(await scroll()).toEqual(origin);
    expect(await list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await expect(rows.last()).toHaveAttribute('aria-pressed', 'true');
    const input = page.locator('input[data-metric-plan-ref]').first();
    await expect(input).toHaveValue(names.at(-1)!);
    await input.fill(names[0]);
    await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(input).toBeFocused();
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    expect([...missing]).toEqual([]);
  });
}

test('rejects oversized selections in the full inventory without closing the dialog or submitting a draft', async ({
  page
}) => {
  const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
  const valid = 'system_load';
  const oversized = 'metric_' + 'x'.repeat(250);
  await routeMetricLabels(page);
  await routeMetricInventory(page, [valid, oversized]);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.goto('/explore?signal=metrics&timeRange=last-30m');
  const catalog = page.locator('[data-metric-catalog]');
  await catalog.getByRole('button', { name: 'View metric inventory' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Metric inventory' });
  const pick = async (name: string) => {
    await dialog.getByRole('button', { name, exact: true }).press('Enter');
    await dialog.getByRole('button', { name: 'Use in query' }).press('Enter');
  };
  const field = page.locator('input[data-metric-plan-ref]').first();
  await pick(oversized);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('too large');
  await expect(field).toHaveValue('');
  await pick(valid);
  await expect(dialog).toBeHidden();
  await expect(field).toHaveValue(valid);
  await expect(catalog.getByRole('alert')).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has('query')).toBe(false);
  expect(errors).toEqual([]);
  expect([...missing]).toEqual([]);
});
