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
import { rect, resize, responseGate } from './visual-interactions';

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
    const request = new URL(route.request().url()).searchParams;
    const start = Number(request.get('start'));
    const end = Number(request.get('end'));
    const fields = [
      { name: '__ts__', type: 'time', unit: null },
      { name: '__value__', type: 'number', unit: null }
    ];
    // A time change can keep the old table visible until the next response arrives.
    const frames = ['east', end - start === 900_000 ? 'west-15m' : 'west'].map((zone, index) => ({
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
  test(`Dashboard names can be filtered, exported and opened by keyboard at ${width}px`, async ({ page }) => {
    const english = width === 1331;
    await page.setViewportSize({ width, height: 901 });
    await prepareVisualPage(page, 'dashboards', english ? 'en-US' : 'zh-CN');
    const row = {
      title: dashboard.spec.display.name,
      dashboardKey: dashboard.metadata.name,
      version: 'hertzbeat-perses-v1',
      document: dashboard,
      revision: 0,
      sharingScope: 'workspace'
    };
    await page.route('**/api/signal/dashboard', route => route.fulfill({ json: { code: 0, data: [row] } }));
    await page.goto('/observability/dashboards');
    const main = page.getByRole('main');
    await main.getByRole('button', { name: english ? 'All dashboards' : '全部仪表盘' }).press('Enter');
    const filter = main.getByRole('textbox', { name: english ? 'Search dashboards by name' : '按名称搜索仪表盘' });
    const name = main.getByRole('link', { name: row.title });
    await expect(name).toHaveAttribute('href', `/observability/dashboards?dashboard=${row.dashboardKey}`);
    await expect(main.getByText(english ? 'Shared in this workspace' : '当前工作区共享')).toBeVisible();
    await filter.fill('no-such-dashboard');
    await expect(name).toHaveCount(0);
    await filter.press('Escape');
    await expect(filter).toHaveValue('');
    await expect(filter).toBeFocused();
    const download = page.waitForEvent('download');
    await main.getByRole('button', { name: english ? 'Export original' : '导出原始记录' }).click();
    expect((await download).suggestedFilename()).toBe(`dashboard-original-${row.dashboardKey}.json`);
    await name.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(url => url.searchParams.get('dashboard') === row.dashboardKey);
    await expect(main.getByRole('heading', { name: row.title })).toBeVisible();
  });
  test(`Closing a rejected dashboard import restores keyboard focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await prepareVisualPage(page, 'dashboards', 'en-US');
    await page.goto('/observability/dashboards');

    const trigger = page.getByRole('button', { name: 'Import dashboard', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Import dashboard' });
    const text = dialog.getByRole('textbox', { name: 'Dashboard document JSON' });
    const copy = dialog.getByRole('checkbox', { name: 'Import as a copy with a new ID' });
    await expect(trigger).toBeEnabled();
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
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await group.press('ArrowDown');
  await group.press('Enter');
  const tab = (name: string) => table.getByRole('tab', { name });
  await expect(tab('Storage')).toHaveAttribute('aria-selected', 'true');
  await expect(copy).toHaveAttribute('aria-pressed', 'true');
  await main.getByRole('button', { name: 'Remove panel', exact: true }).press('Enter');
  await expect(copy).toHaveCount(0);
  await tab('Nodes').press('Enter');
  await expect(tab('Nodes')).toHaveAttribute('aria-selected', 'true');
  await expect(title).toHaveValue('JVM memory');
  await settleVisualPage(page);
  await title.fill('Changed while removed');
  await expect(title).toHaveValue('Changed while removed');
  await expect(table.getByRole('button', { name: 'Changed while removed', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await main.getByRole('button', { name: 'Undo panel removal' }).press('Enter');
  await expect(tab('Storage')).toHaveAttribute('aria-selected', 'true');
  await expect(copy).toBeFocused();
  await expect(copy).toHaveAttribute('aria-pressed', 'true');
  await expect(title).toHaveValue('JVM memory copy');
  await tab('Nodes').press('Enter');
  await expect(tab('Nodes')).toHaveAttribute('aria-selected', 'true');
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

test('an editor time change is marked as pending until Query and Cancel discards it', async ({ page }) => {
  const { main, table } = await openTable(page);
  const pending = main.getByRole('status').filter({ hasText: 'Changes pending' });
  const pick = async () => {
    await main.getByRole('combobox', { name: 'Time range', exact: true }).press('Enter');
    await page.getByText('Last 15m', { exact: true }).filter({ visible: true }).click();
  };
  const edit = main.getByRole('button', { name: 'Edit dashboard' });
  await edit.press('Enter');
  await pick();
  await expect(pending).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get('start') === String(start));
  await expect(table.getByText('west', { exact: true })).toBeVisible();
  await main.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await expect(pending).toHaveCount(0);
  await expect(page).toHaveURL(url => url.searchParams.get('start') === String(start));
  await edit.press('Enter');
  await pick();
  await main.getByRole('button', { name: 'Query', exact: true }).press('Enter');
  await expect(table.getByText('west-15m', { exact: true })).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(page).toHaveURL(url => url.searchParams.get('duration') === '15m');
});

test('a time preset sends one query, Back restores the fixed range and All dashboards stays open', async ({ page }) => {
  const requests: URLSearchParams[] = [];
  page.on('request', r => {
    const url = new URL(r.url());
    if (url.pathname === '/api/ingestion/otlp/metrics/console') requests.push(url.searchParams);
  });
  const { main, table, dashboardKey } = await openTable(page);
  expect(requests).toHaveLength(1);
  await main.getByRole('combobox', { name: 'Time range', exact: true }).press('Enter');
  await page.getByText('Last 15m', { exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('duration') === '15m');
  await expect(table.getByText('west-15m', { exact: true })).toBeVisible();
  await expect(table.getByText('west', { exact: true })).toBeHidden();
  await settleVisualPage(page);
  expect(requests).toHaveLength(2);
  expect(Number(requests[1].get('end')) - Number(requests[1].get('start'))).toBe(900000);
  await page.goBack();
  await expect(page).toHaveURL(url => url.searchParams.get('start') === String(start));
  await expect(table.getByText('west', { exact: true })).toBeVisible();
  await expect(table.getByText('west-15m', { exact: true })).toBeHidden();
  await settleVisualPage(page);
  expect(requests).toHaveLength(3);
  expect(requests[2].get('start')).toEqual(String(start));
  expect(requests[2].get('end')).toEqual(String(end));
  await main.getByRole('button', { name: 'All dashboards' }).press('Enter');
  await expect(main.getByRole('textbox', { name: 'Search dashboards by name' })).toBeVisible();
  await expect(page).toHaveURL(url => !url.searchParams.has('dashboard'));
  await page.goBack();
  await expect(page).toHaveURL(url => url.searchParams.get('dashboard') === dashboardKey);
  await expect(table.getByText('west', { exact: true })).toBeVisible();
});

test('a pending home selection cannot replace a new dashboard or an import', async ({ page }) => {
  await prepareVisualPage(page, 'dashboards', 'en-US');
  const gate = responseGate();
  const row = {
    version: 'hertzbeat-perses-v1',
    dashboardKey: dashboard.metadata.name,
    title: dashboard.spec.display.name,
    document: dashboard,
    revision: 0
  };
  await page.route('**/api/signal/dashboard', async route => {
    await gate.pending;
    await route.fulfill({ json: { code: 0, data: [row] } });
  });
  const main = page.getByRole('main');
  const create = main.getByRole('button', { name: 'New dashboard', exact: true });
  const upload = main.getByRole('button', { name: 'Import dashboard', exact: true });
  try {
    await page.goto('/observability/dashboards');
    await expect(create).toBeDisabled();
    await expect(upload).toBeDisabled();
  } finally {
    gate.release();
  }
  await expect(create).toBeEnabled();
  await expect(upload).toBeEnabled();
  await create.press('Enter');
  const name = main.getByRole('textbox', { name: 'Dashboard name', exact: true });
  await expect(name).toHaveValue('Untitled dashboard');
  await name.fill('New checkout');
  await expect(page).toHaveURL(url => url.searchParams.get('dashboard') === row.dashboardKey);
  await expect(name).toHaveValue('New checkout');
  await expect(main.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
});

test('saving a new dashboard never exposes the previous board for the next Edit', async ({ page }) => {
  const { main, dashboardKey } = await openTable(page);
  const previous = tableDashboard();
  const rows = [
    { version: 'hertzbeat-perses-v1', dashboardKey, title: previous.spec.display.name, document: previous, revision: 0 }
  ];
  const writes: string[] = [];
  await page.route('**/api/signal/dashboard', route => {
    const request = route.request();
    if (request.method() !== 'PUT') return route.fulfill({ json: { code: 0, data: rows } });
    const body = request.postDataJSON() as { dashboardKey: string; document: typeof previous; version: string };
    writes.push(body.dashboardKey);
    const record = { ...body, title: body.document.spec.display.name, revision: writes.length - 1 };
    const index = rows.findIndex(row => row.dashboardKey === record.dashboardKey);
    if (index === -1) rows.push(record);
    else rows[index] = record;
    return route.fulfill({ json: { code: 0, data: record } });
  });
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const title = main.getByRole('textbox', { name: 'Dashboard name', exact: true });
  await button('New dashboard').press('Enter');
  await title.fill('Checkout response');
  await main.evaluate(root => {
    const observer = new MutationObserver(() => {
      const buttons = Array.from(root.querySelectorAll('button'));
      const edit = buttons.find(b => b.textContent?.trim() === 'Edit dashboard');
      if (!edit) return;
      observer.disconnect();
      const directory = buttons.find(b => b.textContent?.trim() === 'All dashboards');
      root.setAttribute(
        'data-directory-ready',
        String(!!directory && !directory.querySelector('[aria-label="loading"]'))
      );
      root.setAttribute('data-first-edit-key', new URL(location.href).searchParams.get('dashboard') ?? '');
      root.setAttribute('data-first-edit-title', String(root.textContent?.includes('Checkout response')));
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
  });
  await button('Save').press('Enter');
  await expect(button('Edit dashboard')).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).not.toBe(dashboardKey);
  await expect(main).toHaveAttribute('data-first-edit-key', writes[0]);
  await expect(main).toHaveAttribute('data-directory-ready', 'true');
  await expect(button('All dashboards')).toBeEnabled();
  await expect(main).toHaveAttribute('data-first-edit-title', 'true', { timeout: 1500 });
  await button('Edit dashboard').press('Enter');
  await expect(title).toHaveValue('Checkout response');
  await title.fill('Checkout response updated');
  await button('Save').press('Enter');
  await expect(button('Edit dashboard')).toBeVisible();
  expect(writes).toEqual([writes[0], writes[0]]);
  expect(rows[0].title).toEqual(previous.spec.display.name);
});

test('export and confirmed deletion refer to the same open dashboard revision', async ({ page }) => {
  const { main, dashboardKey } = await openTable(page);
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const download = page.waitForEvent('download');
  await button('Export document').press('Enter');
  expect((await download).suggestedFilename()).toBe('dashboard-' + dashboardKey + '.json');
  const deletions: string[] = [];
  await page.route('**/api/signal/dashboard/' + dashboardKey + '?*', route => {
    const request = route.request();
    if (request.method() !== 'DELETE') return route.fallback();
    deletions.push(...new URL(request.url()).searchParams.getAll('revision'));
    return route.fulfill({ json: { code: 0, data: null } });
  });
  await page.route('**/api/signal/dashboard', route => route.fulfill({ json: { code: 0, data: [] } }));
  await button('Delete').press('Enter');
  const confirmation = page.getByText('Delete this shared dashboard?', { exact: true });
  await expect(confirmation).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await expect(confirmation).toBeHidden();
  expect(deletions).toEqual([]);
  await button('Delete').press('Enter');
  await page.getByRole('button', { name: 'OK', exact: true }).press('Enter');
  await expect.poll(() => deletions).toEqual(['0']);
  await expect(main.getByRole('button', { name: 'New dashboard', exact: true })).toBeVisible();
  await expect(page).toHaveURL(url => !url.searchParams.has('dashboard'));
});
