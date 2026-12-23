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

import { expect, test, type Page } from '@playwright/test';
import dashboard from '../../src/platform/perses/model/fixtures/supported-dashboard.json' with { type: 'json' };
import { prepareVisualPage } from './visual-page';
import { observeMetricStrokes, routeMetricFrames, type Histogram } from './production-metric-chart-fixture';

const buckets: [Histogram, Histogram] = [
  {
    count: '3',
    sum: '5',
    buckets: [
      [0, '0', '1', '1'],
      [0, '1', '2', '2']
    ]
  },
  {
    count: '8',
    sum: '11',
    buckets: [
      [0, '0', '1', '3'],
      [0, '1', '2', '5']
    ]
  }
];
const longLabel = 'checkout-node-with-a-long-reported-hostname-'.repeat(3);

async function openDashboard(
  page: Page,
  plugins: Array<[string, Record<string, unknown>]>,
  distribution = false,
  secondary = true
) {
  await prepareVisualPage(page, 'dashboards', 'en-US');
  const { start, end, metric } = await routeMetricFrames(
    page,
    false,
    'ms',
    distribution ? buckets : undefined,
    longLabel
  );
  const document = structuredClone(dashboard);
  const layout = document.spec.layouts[0].spec;
  const item = layout.items[0];
  const panels: Record<string, unknown> = {};
  document.spec.variables.length = 0;
  layout.items = plugins.map(([kind, spec], index) => {
    const panel = structuredClone(dashboard.spec.panels.jvm);
    const isText = kind === 'Markdown';
    const query = { signal: 'metrics', queryKind: 'time-series', metric: { name: metric, groupBy: 'station' } };
    Object.assign(panel.spec.queries[0].spec.plugin.spec, { query });
    if (isText) panel.spec.queries.length = 0;
    else if (secondary && !distribution && kind !== 'StatChart') {
      const second = structuredClone(panel.spec.queries[0]);
      Object.assign(second.spec.plugin.spec.query.metric, { name: 'secondary_water_level' });
      panel.spec.queries.push(second);
    }
    Object.assign(panel.spec, { display: { name: kind }, plugin: { kind, spec } });
    const id = kind.toLowerCase();
    panels[id] = panel;
    return { ...item, x: 0, y: index * 9, width: 24, height: 9, content: { $ref: '#/spec/panels/' + id } };
  });
  Object.assign(document.spec, { panels });
  const dashboardKey = document.metadata.name;
  const row = {
    version: 'hertzbeat-perses-v1',
    title: document.spec.display.name,
    dashboardKey,
    document,
    revision: 0
  };
  await page.route('**/api/signal/dashboard', async route => {
    if (route.request().method() === 'PUT') {
      const payload = route.request().postDataJSON() as { document: typeof document };
      row.document = payload.document;
      row.revision++;
      return route.fulfill({ json: { code: 0, data: row } });
    }
    return route.fulfill({ json: { code: 0, data: [row] } });
  });
  await page.goto(
    '/observability/dashboards?' +
      new URLSearchParams({
        dashboard: dashboardKey,
        start: String(start),
        end: String(end),
        timeZone: 'UTC'
      }).toString()
  );
  await expect(page.locator('[data-panel-id]')).toHaveCount(plugins.length);
  return row;
}

test('distribution plugins render native buckets, keep the CSS canvas inside each panel and survive a reload', async ({
  page
}) => {
  await openDashboard(
    page,
    [
      ['HistogramChart', {}],
      ['HeatMapChart', {}]
    ],
    true
  );
  for (const width of [1331, 390]) {
    await page.setViewportSize({ width, height: 901 });
    await page.reload();
    for (const kind of ['HistogramChart', 'HeatMapChart']) {
      const panel = page.locator('[data-dashboard-plugin="' + kind + '"]');
      await expect(panel.locator('canvas').first()).toBeVisible();
      await expect.poll(() => panel.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
  }
});

test('multiple metrics stay independent when opening Explore, with visible values in the narrow table', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 901 });
  await openDashboard(page, [
    ['TimeSeriesTable', {}],
    ['BarChart', { calculation: 'mean' }],
    ['PieChart', { calculation: 'last-number', radius: 30 }],
    ['Markdown', { text: '**Storage** operations' }]
  ]);
  const series = page.locator('[data-panel-id="timeseriestable"]');
  const rows = series.getByRole('row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(longLabel);
  await expect(rows.last()).toContainText('secondary_water_level');
  await expect(page.getByText('Storage', { exact: true })).toBeVisible();
  for (const type of ['BarChart', 'PieChart'])
    await expect(page.locator('[data-dashboard-plugin="' + type + '"] canvas').first()).toBeVisible();
  const menu = series.getByRole('button', { name: 'Open Explore' });
  await menu.press('Enter');
  const choice = page.getByRole('link', { name: / B$/u });
  await expect(choice).toHaveAttribute('href', /query=secondary_water_level/u);
  await page.keyboard.press('Escape');
  const last = rows.first().getByRole('cell').last();
  await expect(last).toContainText('3.5');
  await expect
    .poll(() =>
      last.evaluate(
        cell => cell.getBoundingClientRect().right - cell.closest('[data-panel-id]')!.getBoundingClientRect().right
      )
    )
    .toBeLessThanOrEqual(1);
});

test('invalid JSON follows its panel, blocks Query and Save, and corrected thresholds survive reopening', async ({
  page
}) => {
  const row = await openDashboard(page, [
    ['StatChart', { calculation: 'mean', format: { unit: 'milliseconds' } }],
    ['Markdown', { text: longLabel }]
  ]);
  const main = page.getByRole('main');
  const stat = main.locator('[data-dashboard-plugin="StatChart"]');
  await expect(stat).toContainText('3ms');
  await main.getByRole('button', { name: 'Edit dashboard' }).click();
  await main.getByRole('tab', { name: 'JSON', exact: true }).click();
  const field = main.getByRole('textbox', { name: 'Panel JSON', exact: true });
  const original = JSON.parse(await field.inputValue()) as { spec: { plugin: { spec: Record<string, unknown> } } };
  await field.fill('{"spec":');
  const save = main.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await expect(main.getByRole('button', { name: 'Query', exact: true })).toBeDisabled();
  for (const id of ['markdown', 'statchart'])
    await main.locator('[data-panel-id="' + id + '"] [data-dashboard-edit-panel]').click();
  await expect(field).toHaveValue('{"spec":');
  Object.assign(original.spec.plugin.spec, {
    calculation: 'sum',
    format: { unit: 'milliseconds', decimalPlaces: 3 },
    thresholds: { steps: [{ value: 5, color: '#bb3322' }] }
  });
  await field.fill(JSON.stringify(original));
  await save.press('Enter');
  await expect(main.getByRole('button', { name: 'Edit dashboard' })).toBeVisible();
  expect(row.revision).toBe(1);
  await expect(stat).toContainText('6.000ms');
  await page.reload();
  await expect(stat).toContainText('6.000ms');
  await main.getByRole('button', { name: 'Edit dashboard' }).click();
  await expect(main.getByRole('spinbutton', { name: 'Threshold 1 starts at' })).toHaveValue('5');
});

for (const secondary of [false, true]) {
  test(
    'restores saved metric strokes in a ' + (secondary ? 'multi-query' : 'single-query') + ' dashboard',
    async ({ page }) => {
      await observeMetricStrokes(page);
      const chart = {
        lineWidth: 3,
        lineStyle: 'dashed',
        palette: 'consistent',
        displayUnit: 's',
        legend: false,
        min: 0,
        max: 10
      };
      await openDashboard(
        page,
        [['TimeSeriesChart', { metricView: { mode: 'chart', hidden: [], chart } }]],
        false,
        secondary
      );
      const panel = page.locator(
        secondary ? '[data-dashboard-plugin="TimeSeriesChart"]' : '[data-chart-appearance=workbench]'
      );
      const canvas = panel.locator('canvas[data-dashed-stroke]').first();
      await expect(canvas).toBeVisible({ timeout: 30000 });
      const color = await canvas.getAttribute('data-dashed-stroke');
      await page.reload();
      await expect(canvas).toHaveAttribute('data-dashed-stroke', color!, { timeout: 30000 });
      await expect(canvas).toBeVisible();
    }
  );
}

test('a grouped single query keeps the exact station name in the dashboard legend', async ({ page }) => {
  await openDashboard(page, [['TimeSeriesChart', { legend: { position: 'bottom', size: 'small' } }]], false, false);
  const panel = page.locator('[data-panel-id="timeserieschart"]');
  await expect(panel.getByText(longLabel, { exact: true })).toBeVisible();
  await expect(panel).not.toContainText('station=');
});
