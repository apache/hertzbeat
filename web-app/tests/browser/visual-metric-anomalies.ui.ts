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
import { metricFixtureContext, routeMetricLabels } from './production-metric-chart-fixture';
import { prepareVisualPage } from './visual-page';

test('a signed anomaly range follows formula visibility after pointer and keyboard changes', async ({ page }) => {
  await page.setViewportSize({ width: 1331, height: 901 });
  const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
  await routeMetricLabels(page);
  const metric = 'test_water_level';
  const start = Date.UTC(2025, 9);
  const intervalSeconds = 600;
  const slot = intervalSeconds * 1000;
  const values = [-7, 7, -3, 4, -6, 11, -9, 2, 8, -3, 8, 3, 14, 4, 3, 3, 0, 1, 4, 3, 2, 5, 1, 2];
  const end = start + slot * values.length - 1;
  const metricPlan = JSON.stringify({
    version: 1,
    queries: [
      {
        refId: 'a',
        metric,
        groupBy: 'station',
        aggregation: 'avg',
        rollupPlan: { mode: 'fixed', intervalSeconds, aggregation: 'avg' }
      }
    ],
    formulas: [{ id: 'f1', expression: "anomalies(a, 'basic', 2)" }]
  });
  const windows = new Set<number>();
  await page.route('**/api/ingestion/otlp/metrics/console?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const from = Number(params.get('start'));
    const to = Number(params.get('end'));
    windows.add(from);
    const data = values.map((v, i): [number, string] => [from + i * slot, String(v)]).filter(([stamp]) => stamp <= to);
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
  const params = new URLSearchParams({ signal: 'metrics', metricPlan, start: String(start), end: String(end) });
  await page.goto('/explore?' + params.toString());
  const canvas = page.getByRole('img', { name: 'Metric trend' }).locator('canvas').first();
  // A neutral translucent area occupies roughly a third of this signed fixture.
  // Check an area, not individual pixel positions, fonts or animation frames.
  const shadedFraction = () =>
    canvas.evaluate((c: HTMLCanvasElement) => {
      const pixels = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let covered = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const alpha = pixels[i + 3];
        if (alpha < 35 || alpha > 110) continue;
        const r = pixels[i],
          g = pixels[i + 1],
          b = pixels[i + 2];
        if (Math.max(r, g, b) - Math.min(r, g, b) < 12) covered++;
      }
      return (covered * 4) / pixels.length;
    });
  const toggle = page.getByRole('checkbox', { name: /f1.*anomalies/i });
  await expect(canvas).toBeVisible();
  await expect(toggle).toBeChecked();
  await expect.poll(shadedFraction).toBeGreaterThan(0.15);
  expect(windows).toEqual(new Set([start, start - 12 * slot]));
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect.poll(shadedFraction).toBeLessThan(0.06);
  await toggle.press('Space');
  await expect(toggle).toBeChecked();
  await expect.poll(shadedFraction).toBeGreaterThan(0.15);
  expect([...missing]).toEqual([]);
});
