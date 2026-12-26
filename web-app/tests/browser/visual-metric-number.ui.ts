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

test('shows the latest zoned sample and keeps the selected number calculation after reload', async ({ page }) => {
  const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
  const { start, end, metric } = await routeMetricFrames(page, false, 'm', undefined, 'harbor');
  await routeMetricLabels(page);
  const plan = { version: 1, queries: [{ refId: 'a', metric, alias: 'Harbor level' }], formulas: [] };
  const params = new URLSearchParams({
    signal: 'metrics',
    timeZone: 'Asia/Seoul',
    start: String(start),
    end: String(end),
    metricPlan: JSON.stringify(plan),
    metricView: JSON.stringify({ mode: 'number', hidden: [] })
  });
  await page.goto('/explore?' + params.toString());
  const card = page.locator('[data-metric-number]').filter({ hasText: 'Harbor level' });
  await expect(card).toHaveCount(1);
  await expect(card.locator('strong')).toHaveText('3.5');
  await expect(card.locator('time')).toHaveAttribute('datetime', new Date(end).toISOString());
  const local = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).format(end);
  await expect(card.locator('time')).toContainText(local);
  const select = page.getByRole('combobox', { name: 'Sample calculation' });
  await select.press('Enter');
  await expect(select).toHaveAttribute('aria-expanded', 'true');
  const dropdown = page.locator('.ant-select-dropdown:visible');
  await expect(dropdown).not.toHaveClass(/ant-slide-(up|down)-(appear|enter|leave)/u);
  await expect(dropdown).toHaveCSS('opacity', '1');
  await dropdown.getByText('Average', { exact: true }).click();
  await expect(select).toHaveAttribute('aria-expanded', 'false');
  await expect(card.locator('strong')).toHaveText('3');
  await expect(card.locator('time')).toHaveCount(0);
  await expect
    .poll(() => JSON.parse(new URL(page.url()).searchParams.get('metricView') ?? '{}') as unknown)
    .toMatchObject({ mode: 'number', numberCalculation: 'avg' });
  await page.reload();
  await expect(card.locator('strong')).toHaveText('3');
  await expect(card.locator('time')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 901 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect([...missing]).toEqual([]);
});
