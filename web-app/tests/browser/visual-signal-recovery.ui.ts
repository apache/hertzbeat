/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { openVisualPage, settleVisualPage } from './visual-page';
import { metricFixtureContext } from './production-metric-chart-fixture';
import { resize } from './visual-interactions';

for (const entry of ['metrics', 'metric-query', 'logs', 'traces', 'groups'] as const) {
  test('Review query returns to the current form without resubmitting empty ' + entry, async ({ page }) => {
    const signal = entry === 'metric-query' ? 'metrics' : entry;
    await openVisualPage(page, 'explore-' + signal, 'en-US');
    let reads = 0;
    const path = {
      metrics: 'ingestion/otlp/metrics/console',
      logs: 'logs/list',
      traces: 'traces/list',
      groups: 'traces/stats/groups'
    }[signal];
    await page.route('**/api/' + path + '?*', route => {
      reads++;
      const params = new URL(route.request().url()).searchParams;
      const { start, end } = metricFixtureContext(params);
      const response = {
        metrics: {
          context: metricFixtureContext(params),
          query: params.get('query'),
          datasource: 'Greptime-promql',
          queryMode: 'promql',
          stats: { totalSeries: 0, nonEmptySeries: 0, latestObservedAt: null },
          emptyStateReason: null,
          errorMessage: null,
          results: { refId: 'otlp-metrics-console', status: 200, msg: null, frames: [] }
        },
        logs: { content: [], totalElements: 0, pageIndex: 0, pageSize: Number(params.get('pageSize') ?? 20) },
        traces: { content: [], totalElements: 0, number: 0, size: 20, totalPages: 0 },
        groups: {
          state: 'ready',
          population: 'matched_traces',
          window: { start, end, endExclusive: params.get('endExclusive') === 'true' },
          coverage: { mode: 'window', rowLimit: null, scannedRows: null, truncated: false },
          data: {
            groupBy: 'serviceName',
            orderBy: 'count-desc',
            membership: 'multiple',
            totalCount: 0,
            groups: [],
            truncated: false
          }
        }
      };
      return route.fulfill({ json: { code: 0, data: response[signal], msg: null } });
    });
    if (entry === 'metric-query') {
      const url = new URL(page.url());
      url.searchParams.set('query', 'test_water_level');
      await page.goto(url.toString());
    } else if (signal === 'metrics') {
      const metric = page.locator('input[data-metric-plan-ref]').first();
      await metric.fill('test_water_level');
      await metric.press('Escape');
      await page.getByRole('button', { name: 'Query', exact: true }).click();
    } else await page.reload();
    const review = page.getByRole('button', { name: 'Review query' });
    const form = page.getByRole('form', { name: 'Explore query controls' });
    if (entry === 'metrics')
      await expect(page.locator('[data-metric-output-state=no-output]')).toContainText('No data');
    await expect(review).toBeVisible();
    await settleVisualPage(page);
    expect(reads).toBeGreaterThan(0);
    const draft = page.locator('input[data-metric-plan-ref]').first();
    if (signal === 'metrics') {
      await draft.fill('test_water_pressure');
      await draft.press('Escape');
    }
    const completed = reads;
    const url = page.url();
    for (const width of [1331, 390]) {
      await resize(page, width);
      if (signal === 'metrics') {
        await page.locator('summary').filter({ hasText: 'Metric queries and formulas' }).press('Enter');
        await expect(draft).toBeHidden();
      }
      await review.press('Enter');
      const target = signal === 'metrics' ? draft : form;
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport();
      await expect(page).toHaveURL(url);
      if (signal === 'metrics') await expect(draft).toHaveValue('test_water_pressure');
      expect(reads).toBe(completed);
    }
  });
}
