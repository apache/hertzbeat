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
import { prepareVisualPage, settleVisualPage } from './visual-page';
import { rect, resize } from './visual-interactions';

const url = 'https://example.invalid/receipt';
const end = Date.parse('2026-12-07T10:30:00Z');
const start = end - 120000;
function tableDashboard() {
  const panel = structuredClone(dashboard.spec.panels.jvm);
  const query = panel.spec.queries[0].spec.plugin.spec.query;
  Object.assign(query, { context: { serviceName: 'storefront' }, metric: { ...query.metric, groupBy: 'zone' } });
  const action = { name: 'Report', method: 'POST', type: 'webhook', batchMode: 'individual', url, contentType: 'none' };
  panel.spec.plugin = Object.assign({}, panel.spec.plugin, {
    kind: 'Table',
    spec: { density: 'compact', selection: { enabled: true }, actions: { actionsList: [action] } }
  });
  const layouts = structuredClone(dashboard.spec.layouts);
  const item = layouts[0].spec.items[0];
  layouts[0].spec.items = [{ ...item, width: 24, height: 12 }];
  Object.assign(layouts[0].spec, { display: { title: 'Database capacity', collapse: { open: true } } });
  return { ...dashboard, spec: { ...dashboard.spec, panels: { jvm: panel }, layouts, variables: [] } };
}

async function openTable(page: Page, withTabs = false) {
  await prepareVisualPage(page, 'dashboards', 'en-US');
  const document = tableDashboard();
  if (withTabs) {
    const first = document.spec.layouts[0].spec.items[0];
    Object.assign(document.spec, {
      layouts: [
        {
          kind: 'Tabs',
          spec: {
            tabs: [
              { name: 'Nodes', items: [first] },
              { name: 'Storage', items: [] }
            ],
            defaultTab: 0
          }
        }
      ]
    });
  }

  const dashboardKey = document.metadata.name;
  const row = {
    version: 'hertzbeat-perses-v1',
    title: document.spec.display.name,
    dashboardKey,
    document,
    revision: 0
  };
  await page.route('**/api/signal/dashboard', route => route.fulfill({ json: { code: 0, data: [row] } }));
  await page.route('**/api/signal/dashboard-actions/targets', route =>
    route.fulfill({ json: { code: 0, data: [{ url, methods: ['POST'], headers: [], credentialRefs: [] }] } })
  );
  await page.route('**/api/ingestion/otlp/metrics/console?*', route => {
    const fields = [
      { name: '__ts__', type: 'time', unit: null },
      { name: '__value__', type: 'number', unit: null }
    ];
    const frames = ['east', 'west'].map((zone, index) => ({
      schema: { fields, meta: null, labels: { __name__: 'jvm_memory_used_bytes', zone } },
      data: [[end - 1000, String(index + 1)]]
    }));
    const data = {
      context: {
        start,
        end,
        serviceName: 'storefront',
        entityId: null,
        entityName: null,
        entityType: null,
        environment: null,
        serviceNamespace: null,
        collectorId: null,
        endpoint: null,
        instance: null,
        operationName: null
      },
      query: 'sum',
      datasource: 'Greptime-promql',
      queryMode: 'promql',
      results: { refId: 'otlp-metrics-console', status: 200, msg: null, frames },
      stats: { totalSeries: frames.length, nonEmptySeries: frames.length, latestObservedAt: end - 1000 },
      emptyStateReason: null,
      errorMessage: null
    };
    return route.fulfill({ json: { code: 0, data } });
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
  const main = page.getByRole('main');
  const table = main.getByRole('region', { name: 'Dashboard panels' });
  await expect(table.getByText('west', { exact: true })).toBeVisible();
  await settleVisualPage(page);
  return { main, table, dashboardKey };
}

for (const width of [1331, 390]) {
  test(`Closing a rejected dashboard import restores keyboard focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await prepareVisualPage(page, 'dashboards', 'en-US');
    await page.goto('/observability/dashboards');

    const trigger = page.getByRole('button', { name: 'Import dashboard', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Import dashboard' });
    const text = dialog.getByRole('textbox', { name: 'Dashboard document JSON' });
    const copy = dialog.getByRole('checkbox', { name: 'Import as a copy with a new ID' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await copy.press('Space');
    await expect(copy).toBeChecked();
    await text.fill('{');
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Open import draft' })).toBeDisabled();
    await text.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(text).toHaveValue('');
    await expect(copy).not.toBeChecked();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
}

test('Dashboard row selection aligns the checkbox with its label at each editor width', async ({ page }) => {
  const { main } = await openTable(page);
  await main.getByRole('button', { name: 'Edit dashboard', exact: true }).click();
  await main.locator('summary').filter({ hasText: 'Row actions' }).click();
  const label = main.getByText('Select rows and inspect values', { exact: true });
  // Ant visually hides the native input. WebKit positions its box above the painted control.
  const mark = main
    .locator('label')
    .filter({ has: page.getByRole('checkbox', { name: 'Select rows and inspect values' }) })
    .locator('.ant-checkbox-inner');
  for (const width of [1331, 820, 390]) {
    await resize(page, width);
    const [box, text] = await Promise.all([rect(mark), rect(label)]);
    expect(Math.abs(box.center - text.center)).toBeLessThanOrEqual(1);
    expect(text.x).toBeGreaterThanOrEqual(box.right - 1);
  }
});

test('Only a single selected dashboard row can be previewed and explicitly confirmed', async ({ page }) => {
  const { table, dashboardKey } = await openTable(page);
  const requests: string[] = [];
  await page.route('**/api/signal/dashboard-actions/*', async route => {
    const r = route.request(),
      payload = r.postDataJSON() as unknown;
    const name = new URL(r.url()).pathname.split('/').at(-1)!;
    expect(payload).toMatchObject({ dashboardKey, revision: 0, panelId: 'jvm', actionIndex: 0, row: { zone: 'west' } });
    expect(payload).not.toHaveProperty('action');
    requests.push(name);
    const data =
      name === 'saved-preview'
        ? { method: 'POST', url, headers: {}, body: '' }
        : { status: 200, elapsedMs: 1, result: { accepted: 'yes' } };
    await route.fulfill({ json: { code: 0, data } });
  });
  const checks = table.getByRole('checkbox');
  const trigger = table.getByRole('button', { name: 'Report', exact: true });
  await checks.nth(1).click();
  await expect(trigger).toBeVisible();
  await checks.nth(2).click();
  await expect(trigger).toHaveCount(0);
  await checks.nth(1).click();
  const dialog = page.getByRole('dialog');
  for (const confirm of [false, true]) {
    await trigger.press('Enter');
    await expect(dialog).toContainText('west');
    await expect(dialog).not.toContainText('east');
    await dialog.getByRole('button', { name: 'Preview request', exact: true }).press('Enter');
    const execute = dialog.getByRole('button', { name: 'Execute action', exact: true });
    await expect(execute).toBeVisible();
    expect(requests).not.toContain('execute');
    if (confirm) {
      await execute.press('Enter');
      await expect(dialog.getByRole('status')).toBeFocused();
      await expect(dialog.getByRole('status')).toContainText('accepted');
      await expect(execute).toHaveCount(0);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  expect(requests).toEqual(['saved-preview', 'saved-preview', 'execute']);
});

test('Group state, dashboard time and panel actions stay aligned across viewport sizes', async ({ page }) => {
  const { main, table } = await openTable(page);
  const button = table.getByRole('button', { name: 'Database capacity', exact: true });
  const refresh = table.getByRole('button', { name: 'Refresh', exact: true });
  const header = table.getByRole('heading', { level: 3 });
  const link = table.getByRole('link', { name: 'Open Explore' });
  const arrow = button.locator('[data-hb-disclosure-chevron]');
  const panel = table.locator('[data-panel-id=jvm]');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(main).not.toContainText('UTC · UTC');
  const expanded = await arrow.evaluate(el => getComputedStyle(el).transform);
  await button.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(refresh).toBeHidden();
  await expect(button).toBeFocused();
  await expect.poll(() => arrow.evaluate(el => getComputedStyle(el).transform)).not.toEqual(expanded);
  await button.press('Space');
  await expect(table.getByText('west', { exact: true })).toBeVisible();
  for (const width of [1331, 820, 390]) {
    await resize(page, width);
    const [title, explore, action, body] = await Promise.all([
      rect(header),
      rect(link),
      rect(refresh),
      rect(table.getByRole('table').first())
    ]);
    if (width > 390) {
      expect(Math.abs(title.center - action.center)).toBeLessThanOrEqual(1);
      expect(Math.abs(explore.center - action.center)).toBeLessThanOrEqual(1);
    }
    expect(await panel.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    expect(body.y - action.y - action.height).toBeGreaterThanOrEqual(7);
  }
});

test('Moving and undoing a copied panel reveals its tab, keeps selection and preserves other edits', async ({
  page
}) => {
  const { main, table } = await openTable(page, true);
  await main.getByRole('button', { name: 'Edit dashboard' }).press('Enter');
  await main.getByRole('button', { name: 'Duplicate panel' }).press('Enter');
  const copy = table.getByRole('button', { name: 'JVM memory copy' });
  const title = main.getByRole('textbox', { name: 'Panel title' });
  await expect(copy).toHaveAttribute('aria-pressed', 'true');
  const group = main.getByRole('combobox', { name: 'Panel group' });
  await group.press('Enter');
  await page.locator('.ant-select-item-option-content').filter({ hasText: 'Storage' }).click();
  const tab = (name: string) => table.getByRole('tab', { name });
  await expect(tab('Storage')).toHaveAttribute('aria-selected', 'true');
  await expect(copy).toHaveAttribute('aria-pressed', 'true');
  await main.getByRole('button', { name: 'Remove panel', exact: true }).press('Enter');
  await expect(copy).toHaveCount(0);
  await tab('Nodes').press('Enter');
  await title.fill('Changed while removed');
  await main.getByRole('button', { name: 'Undo panel removal' }).press('Enter');
  await expect(tab('Storage')).toHaveAttribute('aria-selected', 'true');
  await expect(copy).toBeFocused();
  await expect(copy).toHaveAttribute('aria-pressed', 'true');
  await expect(title).toHaveValue('JVM memory copy');
  await tab('Nodes').press('Enter');
  await expect(title).toHaveValue('Changed while removed');
  await main.getByRole('button', { name: 'Duplicate panel' }).press('Enter');
  const secondCopy = table.getByRole('button', { name: 'Changed while removed copy' });
  await expect(secondCopy).toBeVisible();
  await main.getByRole('button', { name: 'Remove panel', exact: true }).press('Enter');
  await expect(secondCopy).toHaveCount(0);
  await main.getByRole('button', { name: 'Undo panel removal' }).press('Enter');
  await expect(secondCopy).toBeFocused();
  await expect(secondCopy).toHaveAttribute('aria-pressed', 'true');
});
