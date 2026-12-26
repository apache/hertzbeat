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

test('combines two real label names, preserves the ordered split on refresh and keeps the query stable', async ({
  page
}) => {
  const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
  const { start, end, metric } = await routeMetricFrames(page, true, 'm');
  await routeMetricLabels(page);
  const params = new URLSearchParams({
    signal: 'metrics',
    query: metric,
    groupBy: 'service_name',
    start: String(start),
    end: String(end),
    metricView: JSON.stringify({ mode: 'split', hidden: [], splitBy: 'service_name' })
  });
  let queries = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/metrics/console')) queries++;
  });
  await page.goto('/explore?' + params.toString());
  const label = page.getByRole('combobox', { name: 'Split by label' });
  await expect(page.getByRole('heading', { name: 'service_name: checkout', exact: true })).toBeVisible();
  const initial = queries;
  expect(initial).toBeGreaterThan(0);
  await label.click();
  await label.fill('service_namespace');
  await expect(
    page.locator('.ant-select-item-option-content').filter({ hasText: /^service_namespace$/u })
  ).toBeVisible();
  await label.press('Enter');
  await label.press('Escape');
  const title = 'service_name: checkout · service_namespace: orders';
  const heading = page.getByRole('heading', { name: title, exact: true });
  await expect(heading).toBeVisible();
  await expect
    .poll(() => JSON.parse(new URL(page.url()).searchParams.get('metricView') ?? '{}') as unknown)
    .toMatchObject({ splitBy: ['service_name', 'service_namespace'] });
  expect(queries).toBe(initial);
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(page.getByRole('img', { name: title }).locator('canvas').first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 901 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
  await label.press('Backspace');
  await expect(page.getByRole('heading', { name: 'service_name: checkout', exact: true })).toBeVisible();
  await expect
    .poll(() => JSON.parse(new URL(page.url()).searchParams.get('metricView') ?? '{}') as unknown)
    .toMatchObject({ splitBy: 'service_name' });
  expect([...missing]).toEqual([]);
});
