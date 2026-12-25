/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { installBackendContract } from './production-browser-support';

async function openMetric(page: Page, paged = false) {
  const start = 1_750_000_000_000;
  const end = start + 60_000;
  const metric = 'test_water_level';
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  await page.route('**/api/ingestion/otlp/metrics/console?*', route =>
    route.fulfill({
      json: {
        code: 0,
        msg: null,
        data: {
          context: {
            start,
            end,
            entityId: null,
            entityType: null,
            entityName: null,
            serviceName: null,
            serviceNamespace: null,
            environment: null,
            operationName: null
          },
          query: metric,
          datasource: 'Greptime-promql',
          queryMode: 'promql',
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
                  labels: paged
                    ? {
                        __name__: metric,
                        service_name: 'checkout',
                        service_namespace: 'orders',
                        deployment_environment_name: 'production'
                      }
                    : { __name__: metric, station: 'harbor' },
                  meta: null
                },
                data: paged
                  ? Array.from({ length: 101 }, (_, index) => [start + index * 600, '0.392107'])
                  : [
                      [start, '2.5'],
                      [end, '3.5']
                    ]
              }
            ]
          },
          stats: { totalSeries: 1, nonEmptySeries: 1, latestObservedAt: end },
          emptyStateReason: null,
          errorMessage: null
        }
      }
    })
  );
  const params = new URLSearchParams({
    signal: 'metrics',
    query: metric,
    groupBy: paged ? 'service_name' : 'station',
    start: String(start),
    end: String(end)
  });
  await page.goto('/explore?' + params.toString());
  const exploreChart = page.getByRole('img', { name: 'Metric trend' }).locator('canvas').first();
  await expect(exploreChart).toBeVisible({ timeout: 45000 });
  return exploreChart;
}

test('metric samples fit below the sticky header without scrolling into the inactive chart', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const chart = await openMetric(page, true);
  await page.getByRole('tab', { name: 'Data', exact: true }).click();
  const table = page.getByRole('table', { name: 'Samples' });
  await expect(table.locator('tbody tr')).toHaveCount(100);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 760 });
    const remaining = await table.evaluate(node => {
      const row = node.querySelector('tbody tr')!;
      return node.parentElement!.clientHeight - node.querySelector('thead')!.clientHeight - row.clientHeight;
    });
    expect.soft(remaining, 'space for a complete sample at ' + width).toBeGreaterThanOrEqual(0);
    const blank = await page.locator('[data-metric-plot]').evaluate(node => node.scrollHeight - node.clientHeight);
    expect.soft(blank, 'inactive chart overflow at ' + width).toBeLessThanOrEqual(1);
  }
  await page.getByRole('tab', { name: 'Chart', exact: true }).click();
  await expect(chart).toBeVisible();
});

test('metric samples tab remains readable in the dark theme', async ({ page }) => {
  await openMetric(page);
  await page.getByRole('switch', { name: /theme/i }).setChecked(true);
  const tab = page.getByRole('tab', { name: 'Data', exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  const result = await new AxeBuilder({ page })
    .include('[data-metric-view-tab]')
    .withRules(['color-contrast'])
    .analyze();
  expect(result.violations.flatMap(item => item.nodes.map(node => node.failureSummary))).toEqual([]);
});

test('Quick Graph mounts the metric chart in its scrollable dialog and keeps it sized across tabs', async ({
  page
}) => {
  const exploreChart = await openMetric(page);
  await page.keyboard.press('g');
  const dialog = page.getByRole('dialog', { name: 'Quick Graphs' });
  const canvas = dialog.getByRole('img', { name: 'Metric trend' }).locator('canvas').first();
  await expect(canvas).toBeVisible();
  await dialog.getByRole('tab', { name: 'Data', exact: true }).click();
  await expect(dialog.getByRole('table', { name: 'Samples' }).locator('tbody tr')).toHaveCount(2);
  await dialog.getByRole('tab', { name: 'Chart', exact: true }).click();
  await expect(canvas).toBeVisible();
  const frame = dialog.locator('[data-perses-primitive="metric-time-series"]');
  const initialWidth = await frame.evaluate(node => node.clientWidth);
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect.poll(() => frame.evaluate(node => node.clientWidth - node.parentElement!.clientWidth)).toBe(0);
  await expect.poll(() => frame.evaluate(node => node.clientWidth)).toBeLessThan(initialWidth);
  await expect(canvas).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(exploreChart).toBeVisible();
});

test('leaves the browser search shortcuts available on the log workbench', async ({ page }) => {
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  await page.goto('/explore?signal=logs&searchSyntax=structured-v1');
  const header = page.getByRole('banner');
  const query = page.getByRole('combobox', { name: 'Logs query', exact: true });
  await expect(query).toBeVisible();
  const allowed = await query.evaluate(element =>
    ['ctrlKey', 'metaKey'].map(modifier =>
      element.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', [modifier]: true, bubbles: true, cancelable: true })
      )
    )
  );
  expect(allowed).toEqual([true, true]);
  await expect(header.getByRole('button', { name: 'Search pages and actions', exact: true })).toHaveCount(0);
  await query.press('g');
  await expect(query).toHaveText('g');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a shared Quick Graph opens by title and closes back to its exact metric query', async ({ page }) => {
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  const params = new URLSearchParams({
    signal: 'metrics',
    timeRange: 'last-1h',
    query: 'test_water_level',
    start: '1750000000000',
    end: '1750000060000',
    timeZone: 'UTC'
  });
  await page.goto('/explore?' + params.toString() + '#quick-graph=Harbor+level');
  const dialog = page.getByRole('dialog', { name: 'Quick Graphs' });
  await expect(dialog.getByRole('textbox', { name: 'Graph title' })).toHaveValue('Harbor level');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(
    url =>
      url.pathname === '/explore' &&
      !url.hash &&
      [...params].every(([key, value]) => url.searchParams.get(key) === value)
  );
});
