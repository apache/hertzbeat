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

import { expect, test, type Page } from '@playwright/test';
import { metricFixtureContext, routeMetricLabels } from './production-metric-chart-fixture';
import { prepareVisualPage } from './visual-page';

for (const width of [1331, 390])
  test('keeps the metric rollup window in the picker, dashboard and source link at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US', 'default', { nativeDate: true });
    await routeMetricLabels(page);
    const metric = 'test_water_level';
    const start = Date.UTC(2025, 9, 7);
    const slot = 7 * 86_400_000;
    const values = [1, 4, 2, 5, 8, 7];
    const end = start + slot * values.length;
    const metricPlan = JSON.stringify({
      version: 1,
      queries: [
        {
          refId: 'a',
          metric,
          groupBy: 'station',
          aggregation: 'avg',
          rollupPlan: { mode: 'calendar', unit: 'week', alignment: 'tuesday', aggregation: 'sum', timeZone: 'UTC' }
        }
      ],
      formulas: []
    });
    const windows: number[][] = [];
    await page.route('**/api/ingestion/otlp/metrics/console?*', route => {
      const params = new URL(route.request().url()).searchParams;
      const from = Number(params.get('start'));
      const to = Number(params.get('end'));
      windows.push([from, to]);
      const data = values
        .map((v, i): [number, string] => [from + i * slot, String(v)])
        .filter(([stamp]) => stamp <= to);
      return route.fulfill({
        json: {
          code: 0,
          msg: null,
          data: {
            context: metricFixtureContext(params),
            query: metric,
            datasource: 'greptime-sql',
            queryMode: 'rollup',
            results: {
              refId: 'otlp-metrics-console',
              status: 200,
              msg: null,
              frames: [
                {
                  schema: {
                    fields: [
                      { name: '__ts__', type: 'time', unit: null },
                      { name: '__value__', type: 'number', unit: 'm' }
                    ],
                    labels: { __name__: metric, station: 'harbor' },
                    meta: null
                  },
                  data
                }
              ]
            },
            stats: { totalSeries: 1, nonEmptySeries: 1, latestObservedAt: data.at(-1)?.[0] },
            emptyStateReason: null,
            errorMessage: null
          }
        }
      });
    });

    const params = new URLSearchParams({
      signal: 'metrics',
      metricPlan,
      timeZone: 'UTC',
      start: String(start),
      end: String(end)
    });
    await page.goto('/explore?' + params.toString());
    const trend = page.getByRole('img', { name: 'Metric trend' }).locator('canvas').first();
    await expect(trend).toBeVisible();
    expect(windows).toContainEqual([start, end]);
    await applyWindow(page);
    await page.locator('[data-signal-view-trigger]:visible').press('Enter');
    const add = page
      .getByRole('dialog', { name: 'Query actions' })
      .getByRole('button', { name: 'Add to dashboard', exact: true });
    await expect(add).toBeEnabled();
    await add.press('Enter');
    await expect(page.getByRole('heading', { name: 'Choose a dashboard for this panel', level: 3 })).toBeVisible();
    await page.getByRole('link', { name: 'Return to source query' }).press('Enter');
    await expect(trend).toBeVisible();
    const returned = new URL(page.url()).searchParams;
    expect(Object.fromEntries(returned)).toMatchObject({ start: String(start), end: String(end), timeZone: 'UTC' });
    expect(JSON.parse(returned.get('metricPlan') ?? 'null')).toEqual(JSON.parse(metricPlan));
    expect(windows.every(([a, b]) => a === start && b === end)).toBe(true);
    expect([...missing]).toEqual([]);
  });

async function applyWindow(page: Page) {
  const time = page.getByRole('button', { name: 'Time range', exact: true });
  await time.press('Enter');
  const picker = page.getByRole('dialog', { name: 'Time range' });
  await picker.getByRole('textbox').first().click();
  await expect(page.getByText(/Up to 366 days/)).toBeVisible();
  const apply = page.getByRole('button', { name: 'Apply time' });
  await expect(apply).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.ant-picker-dropdown:visible')).toBeInViewport({ ratio: 0.95 });
  await apply.click();
  await expect(page.getByRole('button', { name: 'Apply time' })).toBeHidden();
  await expect(picker).toBeHidden();
  await expect(time).toBeFocused();
  await time.press('Enter');
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await expect(time).toBeFocused();
}
