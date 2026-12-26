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

import { expect, test, type Locator } from '@playwright/test';
import { openVisualPage, settleVisualPage } from './visual-page';
import { expectReachable, rect, resize, responseGate } from './visual-interactions';
import { measureResults } from './visual-measurements';
import { installGroupResults, installSpanResults } from './production-workbench-layout-fixtures';
import { inspectGeometry } from './visual-geometry';

async function toolbar(toolbar: Locator, table: Locator) {
  expect((await rect(table.locator('thead tr').first())).height).toBeGreaterThanOrEqual(28);
  expect((await rect(table.locator('tbody tr').first())).height).toBeGreaterThanOrEqual(24);
  const commands = toolbar.locator('button');
  await expect(commands).toHaveCount(3);
  const [toggle, download, columns] = await Promise.all([
    rect(commands.nth(0)),
    rect(commands.nth(1)),
    rect(commands.nth(2))
  ]);
  expect(Math.abs(download.height - columns.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(download.center - columns.center)).toBeLessThanOrEqual(1);
  expect(columns.x - download.right).toBeGreaterThanOrEqual(7);
  expect(columns.x - download.right).toBeLessThanOrEqual(9);
  expect(Math.abs(toggle.center - download.center)).toBeLessThanOrEqual(1);
  const count = await rect(toolbar.locator('[data-signal-result-summary]'));
  expect(Math.abs(count.center - download.center)).toBeLessThanOrEqual(1);
  for (const control of await commands.all()) await expect(control).toHaveAccessibleName(/.+/);
  expect((await rect(table)).y - Math.max(toggle.bottom, columns.bottom, download.bottom)).toBeGreaterThanOrEqual(7);
}

for (const locale of ['en-US', 'zh-CN']) {
  test('trace count, export and columns stay together when the coverage note wraps in ' + locale, async ({ page }) => {
    await openVisualPage(page, 'explore-traces', locale);
    const panel = page.locator('#explore-panel-traces');
    const bar = panel.locator('[data-signal-result-toolbar]');
    const commands = bar.locator('button');
    await expect(commands).toHaveCount(3);
    for (const width of [1331, 1200, 900, 701, 700, 390, 1600, 1331]) {
      await resize(page, width);
      const summary = await rect(bar.locator('[data-signal-result-summary]'));
      const note = await rect(bar.locator('small'));
      const actions = await Promise.all((await commands.all()).map(rect));
      for (const action of actions)
        expect(Math.abs(summary.center - action.center), String(width)).toBeLessThanOrEqual(1);
      expect(Math.abs(actions[2].x - actions[1].right - 8)).toBeLessThanOrEqual(1);
      // The coverage note can wrap below the controls, or between the count and export.
      if (note.y >= actions[0].bottom) {
        expect(note.y - actions[0].bottom, String(width)).toBeGreaterThanOrEqual(7);
      } else {
        expect(note.x - summary.right, String(width)).toBeGreaterThanOrEqual(7);
        expect(actions[1].x - note.right, String(width)).toBeGreaterThanOrEqual(7);
        expect(Math.abs(note.center - summary.center), String(width)).toBeLessThanOrEqual(1);
      }
      expect(await bar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
  });
  test('dragging the center of a span move handle changes order without resizing in ' + locale, async ({ page }) => {
    await openVisualPage(page, 'explore-spans', locale);
    const headers = page.locator('table[data-span-table] th[data-column-id]');
    const service = page.locator('table[data-span-table] th[data-column-id=service]');
    const move = service.locator('[data-column-drag]');
    for (const width of [1331, 900, 390]) {
      await resize(page, width);
      await service.hover();
      const initial = await rect(service);
      const start = await rect(move);
      const handle = await rect(service.locator('[data-column-resize]'));
      expect(start.right).toBeLessThanOrEqual(handle.x);
      expect(Math.abs(handle.right - initial.right)).toBeLessThanOrEqual(1);
      await expectReachable(move);
      const target = await rect(headers.nth(2));
      await page.mouse.move(start.x + start.width / 2, start.center);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width * 0.75, target.center, { steps: 8 });
      await page.mouse.up();
      await expect(headers.nth(2)).toHaveAttribute('data-column-id', 'service');
      expect(Math.abs((await rect(service)).width - initial.width)).toBeLessThanOrEqual(1);
      await move.press('ArrowLeft');
      await expect(headers.nth(1)).toHaveAttribute('data-column-id', 'service');
    }
  });
  test('current span tools keep their order and the filter rail is recoverable in ' + locale, async ({ page }) => {
    await openVisualPage(page, 'explore-spans', locale);
    const panel = page.locator('#explore-panel-traces');
    const bar = panel.locator('[data-signal-result-toolbar]');
    const table = panel.locator('table[data-span-table]');
    const toggle = bar.locator('button[aria-controls=explore-trace-filters]');
    const filters = panel.locator('[data-trace-filter-rail]');
    for (const width of [1331, 390, 900]) {
      await resize(page, width);
      await toolbar(bar, table);
      await toggle.press('Enter');
      await expect(filters).toBeHidden();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(toggle).toBeFocused();
      await toggle.press('Space');
      await expect(filters).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
  });
}

test('announces the displayed Span count instead of the parent trace count', async ({ page }) => {
  await openVisualPage(page, 'explore-spans', 'en-US', 'default', () => installSpanResults(page, 3));
  await expect(page.locator('table[data-span-table] tbody tr:has(td)')).toHaveCount(3);
  await expect(page.getByRole('status', { name: 'Explore query updates' })).toHaveText('Query complete. 3 results.');
});

test('announces the group population separately from the number of group rows', async ({ page }) => {
  await openVisualPage(page, 'explore-groups', 'en-US', 'default', () => installGroupResults(page, 4));
  await expect(page.locator('[data-trace-groups] tbody tr')).toHaveCount(1);
  await expect(page.locator('[data-signal-result-summary]')).toHaveText(/^4\D+/u);
  await expect(page.getByRole('status', { name: 'Explore query updates' })).toHaveText('Query complete. 4 results.');
});

test('keeps measuring the Span toolbar during refresh, failure and retry', async ({ page }) => {
  await openVisualPage(page, 'explore-spans', 'en-US');
  const summary = page.locator('[data-signal-result-summary]');
  const results = page.locator('[data-trace-results]');
  const gate = responseGate();
  const check = async () => {
    await expect(results.locator('table thead')).toBeVisible();
    const samples = await measureResults(page, 2);
    expect(samples).toHaveLength(2);
    for (const { gap } of samples) expect(Math.abs((gap ?? 0) - 8)).toBeLessThanOrEqual(1);
    const { issues } = await inspectGeometry(page);
    expect(issues.filter(item => ['column-gap', 'result-gap'].includes(item.rule))).toEqual([]);
  };
  await check();
  await page.route(
    '**/api/traces/spans**',
    async route => {
      await gate.pending;
      await route.fulfill({ status: 503, json: { message: 'fixture unavailable' } });
    },
    { times: 1 }
  );
  try {
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(summary).toHaveCount(0);
    await check();
  } finally {
    gate.release();
  }
  const retry = results.getByRole('alert').getByRole('button', { name: /retry|try again/i });
  await expect(retry).toBeVisible();
  await check();
  await retry.click();
  await expect(summary).toBeVisible();
  await check();
});

test('resize and reorder span columns, retain widths on reload and reset paging when resizing the page', async ({
  page
}) => {
  await openVisualPage(page, 'explore-spans', 'en-US');
  const table = page.locator('table[data-span-table]');
  const service = table.locator('th[data-column-id=service]');
  const handle = service.locator('[data-column-resize]');
  await service.hover();
  await expectReachable(handle);
  const start = await rect(handle);
  const initial = await rect(service);
  await page.mouse.move(start.x + start.width / 2, start.center);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 40, start.center, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await rect(service)).width - initial.width)).toBe(40);
  await handle.press('ArrowRight');
  await expect.poll(async () => Math.round((await rect(service)).width - initial.width)).toBe(56);
  await service.locator('[data-column-drag]').press('ArrowRight');
  await expect(table.locator('th').nth(2)).toHaveAttribute('data-column-id', 'service');
  await page.reload();
  await expect(table.locator('th').nth(2)).toHaveAttribute('data-column-id', 'service');
  await settleVisualPage(page);
  expect(Math.abs((await rect(service)).width - initial.width - 56)).toBeLessThanOrEqual(1);
  const size = page.getByRole('combobox', { name: 'Rows per page' });
  const response = page.waitForRequest(
    r => r.url().includes('/traces/spans?') && new URL(r.url()).searchParams.get('pageSize') === '50'
  );
  await size.focus();
  await size.selectOption('50');
  const url = new URL((await response).url());
  expect(url.searchParams.get('pageIndex') ?? '0').toBe('0');
  await expect(size).toHaveValue('50');
  await expect(size).toBeFocused();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export current page CSV' }).click();
  expect((await download).suggestedFilename()).toBe('hertzbeat-spans-page-1.csv');
});

test('a collapsed trace trend keeps its retry out of the results and recovers from the keyboard', async ({ page }) => {
  await openVisualPage(page, 'explore-traces', 'en-US');
  const panel = page.locator('#explore-panel-traces');
  const trend = panel.getByRole('region', { name: 'Query trend' });
  const toggle = trend.locator(':scope > details > summary');
  await expect(toggle).toContainText(/1 match · [01] errors?/u);
  const error = trend.locator('[role="alert"]');
  const previous = await toggle.innerText();
  await page.route(
    '**/api/traces/stats/histogram**',
    route => route.fulfill({ status: 503, json: { message: 'fixture unavailable' } }),
    { times: 1 }
  );
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(error).toHaveCount(1);
  await expect(error).toBeHidden();
  await expect(toggle).toContainText(/unavailable|failed/i);
  for (const width of [1331, 390]) {
    await resize(page, width);
    await toggle.focus();
    await expect(toggle).toBeFocused();
    await toggle.press('Enter');
    await expect(error).toBeVisible();
    if (width === 1331) {
      await toggle.press('Space');
      await expect(error).toBeHidden();
    }
  }
  const retry = error.getByRole('button', { name: /retry|try again/i });
  await retry.focus();
  await expectReachable(retry);
  await retry.press('Enter');
  await expect(error).toHaveCount(0);
  await expect(toggle).toHaveText(previous, { useInnerText: true });
  await expect(trend.locator('canvas').first()).toBeVisible();
});

test('bounded groups report the same scan once and retain independently truncated evidence', async ({ page }) => {
  await openVisualPage(page, 'explore-groups', 'en-US');
  const panel = page.locator('#explore-panel-traces');
  const groups = panel.locator('[data-trace-groups]');
  const trend = panel.getByRole('region', { name: 'Query trend' });
  const note = 'Counts cover at most 1500 observed spans.';
  let limited = false;
  await page.route(/\/api\/traces\/(?:stats\/(?:groups|histogram)|facets\/values)\?/u, async route => {
    const url = new URL(route.request().url());
    const query = url.searchParams;
    const window = {
      start: Number(query.get('start')),
      end: Number(query.get('end')),
      endExclusive: query.get('endExclusive') === 'true'
    };
    const truncated = limited && url.pathname.endsWith('/histogram');
    const coverage = { mode: 'bounded', rowLimit: truncated ? 5 : 1500, scannedRows: truncated ? 5 : 3, truncated };
    const sample = { value: 'checkout', count: 1, errorCount: 0 };
    const data = url.pathname.endsWith('/groups')
      ? {
          groupBy: 'serviceName',
          totalCount: 1,
          membership: 'multiple',
          orderBy: 'count-desc',
          groups: [sample, { ...sample, value: 'catalog' }],
          truncated: false
        }
      : url.pathname.endsWith('/values')
        ? {
            field: query.get('field'),
            totalCount: 1,
            missingCount: 0,
            membership: 'multiple',
            values: [sample],
            truncated: false
          }
        : {
            totalCount: 1,
            errorCount: 0,
            intervalMs: window.end - window.start,
            buckets: [{ ...window, count: 1, errorCount: 0 }]
          };
    await route.fulfill({
      json: { code: 0, data: { state: 'ready', population: 'matched_traces', window, coverage, data } }
    });
  });
  await page.reload();
  await expect(groups.locator('tbody tr')).toHaveCount(2);
  await expect(panel.locator('[data-signal-result-summary]')).toHaveText(/^1\D+/u);
  await expect(trend).toContainText('1 match · 0 errors');
  await expect(groups.getByText(note)).toBeVisible();
  await settleVisualPage(page);
  await expect(panel.getByText(note)).toHaveCount(1);
  limited = true;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(trend.getByText(/at most 5 observed spans/u)).toContainText('More evidence exists');
  await expect(groups.getByText(note)).toBeVisible();
  await expect(panel.getByText(note)).toHaveCount(1);
  const search = panel.locator('[data-trace-filter-rail]').getByRole('searchbox');
  const toggle = panel.locator('button[aria-controls=explore-trace-filters]');
  for (const width of [1331, 390]) {
    await resize(page, width);
    await search.fill('service');
    await toggle.press('Enter');
    await expect(search).toBeHidden();
    await expect(toggle).toBeFocused();
    await toggle.press('Space');
    await expect(search).toHaveValue('service');
    await expect(groups.locator('tbody tr')).toHaveCount(2);
  }
});
