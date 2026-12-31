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
import { routeMetricInventory, routeMetricLabels, routeMetricFrames } from './production-metric-chart-fixture';
import { rect } from './visual-interactions';
import { prepareVisualPage } from './visual-page';

for (const width of [1331, 390]) {
  test(
    'editing individual metric labels keeps scope, keyboard focus and the current draft at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 901 });
      const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
      await routeMetricInventory(page, ['system_load']);
      await routeMetricLabels(page);
      await page.goto('/explore?signal=metrics&timeRange=last-30m&serviceName=shop');
      const row = page.locator('[data-metric-query-row="a"]');
      const name = row.getByRole('textbox', { name: 'Metric a', exact: true });
      const filter = row.getByRole('textbox', { name: /^a Label filter/u });
      const group = row.getByRole('combobox', { name: 'a Group by label' });
      const button = (label: string) => row.getByRole('button', { name: label, exact: true });
      await name.fill('system_load');
      await filter.fill('host="one",region!="us-west"');
      await group.fill('station');
      await group.press('Escape');
      await expect(group).toHaveValue('station');
      await expect(group).toHaveAttribute('aria-expanded', 'false');
      const center = (await rect(name)).center;
      for (const action of ['Discover metrics for query a', 'Remove query a']) {
        expect(Math.abs((await rect(button(action))).center - center)).toBeLessThanOrEqual(1);
      }
      const clear = button('Remove grouping by station');
      await group.press('Tab');
      await expect(clear).toBeFocused();
      await clear.press('Tab');
      const options = button('Query a options');
      await expect(options).toBeFocused();
      if (width === 390) {
        expect((await rect(options)).y - (await rect(clear)).bottom).toBeGreaterThanOrEqual(7);
      }
      await options.press('Shift+Tab');
      await clear.press('Enter');
      await expect(group).toBeFocused();
      await expect(group).toHaveValue('');
      await button('Remove host').press('Enter');
      const edit = button('Edit region!=us-west');
      await expect(edit).toBeFocused();
      await edit.press('Enter');
      await expect(filter).toHaveValue('region != "us-west"');
      await expect(filter).toBeFocused();
      await filter.press('Escape');
      await expect(edit).toBeFocused();
      await button('Remove region').press('Space');
      await expect(filter).toBeFocused();
      await filter.fill('service_name="shop",region="' + '区域标签'.repeat(18) + '"');
      await name.focus();
      await expect(button('Remove service_name')).toBeDisabled();
      await expect(button('Remove region')).toBeVisible();
      const longEdit = row.getByRole('button', { name: /^Edit region=.*区域标签/u });
      expect((await rect(longEdit)).height).toBeLessThanOrEqual(52);
      await expect(longEdit).toHaveAccessibleName(/区域标签.*区域标签/u);
      await page.evaluate(() => document.fonts.ready);
      expect(await row.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await button('Remove region').press('Enter');
      await expect(button('Edit service_name=shop')).toBeFocused();
      await expect(name).toHaveValue('system_load');
      expect(new URL(page.url()).searchParams.has('query')).toBe(false);
      await button('Labels for query a').press('Enter');
      const help = page.getByText('Filter syntax', { exact: true });
      await help.press('Enter');
      await expect(page.getByText(/tier NOT EXISTS/u)).toBeVisible();
      await help.press('Escape');
      await expect(button('Labels for query a')).toBeFocused();
      expect([...missing]).toEqual([]);
    }
  );
}

test('advanced errors expose their field and context help follows the active aggregation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 901 });
  const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
  const { start, end, metric } = await routeMetricFrames(page, false, 'm');
  await routeMetricInventory(page, [metric]);
  await routeMetricLabels(page);
  const reads: string[] = [];
  page.on('request', r => {
    if (r.url().includes('/metrics/console?')) reads.push(r.url());
  });
  const metricPlan = JSON.stringify({
    version: 1,
    queries: [{ refId: 'a', metric, aggregation: 'count', step: 'bad' }],
    formulas: []
  });
  await page.goto(
    '/explore?' +
      new URLSearchParams({ signal: 'metrics', metricPlan, start: String(start), end: String(end) }).toString()
  );
  const row = page.locator('[data-metric-query-row="a"]');
  const options = row.getByRole('button', { name: 'Query a options' });
  await expect(options).toHaveAttribute('aria-expanded', 'true');
  const step = row.getByRole('textbox', { name: 'a Step (seconds)' });
  await expect(step).toHaveAttribute('aria-invalid', 'true');
  const warning = page.getByText('a: Enter a supported step.', { exact: true });
  await expect(warning).toBeVisible();
  const invalid = page.getByText(/Invalid query — check the metric/u);
  await expect(invalid).toBeVisible();
  expect(reads).toHaveLength(0);
  await step.fill('60');
  await expect(step).toBeFocused();
  await expect(warning).toHaveCount(0);
  await expect(step).toHaveAttribute('aria-invalid', 'false');
  const help = row.getByRole('button', { name: 'Query help' });
  await help.click();
  const tip = page.getByRole('tooltip').filter({ hasText: 'Count counts contributing series' });
  await expect(tip).toBeVisible();
  await page.mouse.move(1, 1);
  await step.focus();
  await expect(tip).toBeHidden();
  await help.focus();
  await expect(tip).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await options.press('Space');
  await expect(tip).toBeHidden();
  await expect(step).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Query', exact: true }).press('Enter');
  await expect(page.getByRole('img', { name: 'Metric trend' })).toBeVisible();
  await expect(invalid).toBeHidden();
  expect(reads).toHaveLength(1);
  expect(new URL(reads.at(0) ?? '').searchParams.get('step')).toBe('60');
  expect([...missing]).toEqual([]);
});

test('entering filter help before the next frame keeps focus on the chosen control', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 901 });
  await page.clock.install({ time: new Date('2026-12-07T10:29:00Z') });
  await prepareVisualPage(page, 'explore-metrics', 'en-US', 'default', { nativeDate: true });
  await routeMetricInventory(page, ['system_load']);
  await routeMetricLabels(page);
  await page.goto('/explore?signal=metrics&timeRange=last-30m&serviceName=shop');
  const row = page.locator('[data-metric-query-row="a"]');
  await row.getByRole('textbox', { name: 'Metric a', exact: true }).fill('system_load');
  const opener = row.getByRole('button', { name: 'Labels for query a' });
  const key = page.getByRole('combobox', { name: 'Label key', exact: true });
  const help = page.getByText('Filter syntax', { exact: true });
  await expect(opener).toBeVisible();
  await page.clock.pauseAt(new Date('2026-12-07T10:30:00Z'));
  await opener.press('Enter');
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  await help.focus();
  await expect(help).toBeFocused();
  await page.clock.runFor(80);
  await page.clock.resume();
  await expect(help).toBeVisible();
  await expect(help).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/tier NOT EXISTS/u)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await expect(help).toBeHidden();
  await opener.press('Enter');
  await expect(key).toBeFocused();
});
