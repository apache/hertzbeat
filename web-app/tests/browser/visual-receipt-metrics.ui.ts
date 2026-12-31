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
import { routeMetricFrames, routeMetricInventory, routeMetricLabels } from './production-metric-chart-fixture';
import { longMetric } from './production-workbench-layout-fixtures';
import { checkMetricSamples } from './release/readback';
import { prepareVisualPage } from './visual-page';

test('a receipt with a metric opens raw samples without a composed query reference', async ({ page }) => {
  const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
  const { start, end } = await routeMetricFrames(page, false, 's', undefined, 'harbor');
  await routeMetricLabels(page);
  const params = new URLSearchParams({
    signal: 'metrics',
    serviceName: 'checkout',
    start: String(start),
    end: String(end),
    serviceNamespace: 'shop',
    environment: 'preview',
    metricFilter: 'hertzbeat_collector_id=~"^$"',
    intakeProfileId: 'server-direct',
    query: 'gen'
  });
  await page.goto('/explore?' + params.toString());
  await checkMetricSamples(page, { metric: 'gen', value: 3.5 }, 'direct');
  expect([...missing]).toEqual([]);
});

for (const receipt of [true, false]) {
  const source = receipt ? 'the telemetry receipt' : 'an ordinary time window';
  test('catalog selection keeps the metric query mode for ' + source + ' after reload', async ({ page }) => {
    const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
    const { start, end } = await routeMetricFrames(page, false, 's', undefined, 'harbor');
    const filter = 'hertzbeat_collector_id=~"^$"';
    const scope = {
      serviceName: 'checkout',
      serviceNamespace: 'shop',
      environment: 'preview',
      start: String(start),
      end: String(end)
    };
    await routeMetricLabels(page);
    const params = new URLSearchParams({ signal: 'metrics', metricFilter: filter, ...scope });
    if (receipt) params.set('intakeProfileId', 'server-direct');
    await page.goto('/explore?' + params.toString());
    const selection = page.locator('[data-metric-catalog]').getByRole('button', { name: longMetric, exact: true });
    await selection.press('Enter');
    await expect(selection).toHaveAttribute('aria-pressed', 'true');

    async function verifyRead(interact: () => Promise<unknown>) {
      const [request] = await Promise.all([
        page.waitForRequest(r => {
          const url = new URL(r.url());
          return url.pathname === '/api/ingestion/otlp/metrics/console' && url.searchParams.get('query') === longMetric;
        }),
        interact()
      ]);
      const args = new URL(request.url()).searchParams;
      expect(args.getAll('temporalAggregation')).toEqual([
        receipt ? 'rollup_samples:raw' : 'rollup_auto_weighted_v1:raw'
      ]);
      for (const [key, value] of Object.entries({ ...scope, filter })) expect(args.getAll(key)).toEqual([value]);
      await expect(page.getByRole('img', { name: 'Metric trend' }).locator('canvas').first()).toBeVisible();
    }

    await verifyRead(() => page.getByRole('button', { name: 'Query', exact: true }).press('Enter'));
    await verifyRead(() => page.reload());
    if (receipt) await checkMetricSamples(page, { metric: longMetric, value: 3.5 }, 'catalog');
    else await page.getByRole('tab', { name: 'Data', exact: true }).click();
    await expect(page.getByRole('table', { name: 'Samples' }).locator('tbody tr')).toHaveCount(2);
    expect([...missing]).toEqual([]);
  });
}

test('draft scope is shared by catalog, inventory and label discovery before Query', async ({ page }) => {
  const missing = await prepareVisualPage(page, 'explore-metrics', 'en-US');
  const { start, end } = await routeMetricFrames(page, false, 's', undefined, 'harbor');
  await routeMetricLabels(page);
  await routeMetricInventory(page, [longMetric], 'gauge');
  const reads: URL[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/ingestion/otlp/metrics/')) reads.push(url);
  });
  const requests = (name: string) => reads.filter(url => url.pathname.endsWith('/' + name));
  const original = new URLSearchParams({
    signal: 'metrics',
    serviceName: 'checkout',
    start: String(start),
    end: String(end)
  });
  await page.goto('/explore?' + original.toString());
  const catalog = page.locator('[data-metric-catalog]');
  const selection = catalog.getByRole('list').getByRole('button', { name: longMetric, exact: true });
  await expect(selection).toBeVisible();
  await expect(selection).toHaveAccessibleDescription(/Declared type: gauge .*unit: s/u);
  await page.getByRole('textbox', { name: 'Service name', exact: true }).fill('  harbor  ');
  await expect.poll(() => requests('inventory').at(-1)?.searchParams.get('serviceName')).toBe('harbor');
  await selection.press('Enter');
  await expect(selection).toHaveAccessibleDescription(/Declared type: gauge .*unit: s/u);
  await expect.poll(() => requests('labels').length).toBeGreaterThan(0);
  const count = requests('inventory').length;
  await catalog.getByRole('button', { name: 'View metric inventory' }).click();
  const dialog = page.getByRole('dialog', { name: 'Metric inventory' });
  await expect(dialog.getByRole('button', { name: longMetric, exact: true })).toBeVisible();
  await expect.poll(() => requests('inventory').length).toBeGreaterThan(count);
  for (const name of ['inventory', 'labels']) {
    const params = requests(name).at(-1)!.searchParams;
    expect(params.getAll('serviceName')).toEqual(['harbor']);
    expect(params.get('start')).toBe(String(start));
    expect(params.get('end')).toBe(String(end));
  }
  expect(requests('console').filter(url => url.searchParams.has('query'))).toHaveLength(0);
  expect(new URL(page.url()).searchParams.get('serviceName')).toBe('checkout');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Query', exact: true }).press('Enter');
  await expect.poll(() => requests('console').at(-1)?.searchParams.get('query')).toBe(longMetric);
  expect(requests('console').at(-1)?.searchParams.get('serviceName')).toBe('harbor');
  expect([...missing]).toEqual([]);
});
