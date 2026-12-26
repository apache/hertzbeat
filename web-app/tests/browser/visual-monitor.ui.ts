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

import { expect, test, type Route } from '@playwright/test';
import { installMonitorHistory } from './production-operational-fixtures';
import { expectReachable, rect, resize, responseGate } from './visual-interactions';
import { openVisualPage, prepareVisualPage, settleVisualPage } from './visual-page';
import { inspectGeometry } from './visual-geometry';
import { focusIssues } from './visual-focus';
import { checkActionSurface, checkFieldHints, checkLegibility } from './visual-styles';
import tokens from '../../src/shared/theme/visual-tokens.json' with { type: 'json' };

test.describe.configure({ mode: 'parallel' });

const endpoint = '**/api/monitors?*';
const rows = 'tr[data-row-key]';
function monitor(id: number, name = 'checkout-' + id, gmtUpdate = 1787040000000 + id * 60000) {
  return { id, name, app: 'website', instance: 'prod', status: 1, gmtUpdate };
}
function sendPage(route: Route, items: ReturnType<typeof monitor>[]) {
  const params = new URL(route.request().url()).searchParams;
  const pageIndex = Number(params.get('pageIndex'));
  const pageSize = Number(params.get('pageSize'));
  const start = pageIndex * pageSize;
  const content = items.slice(start, start + pageSize);
  return route.fulfill({ json: { code: 0, data: { content, totalElements: items.length, pageIndex, pageSize } } });
}
test('Pointer drag and keyboard bounds preserve a readable Chinese column and its neighbour', async ({ page }) => {
  const name = '订单结算跨区域请求处理延迟_'.repeat(6);
  await openVisualPage(page, 'monitors', 'zh-CN', 'default', () =>
    page.route(endpoint, route => sendPage(route, [monitor(7, name)]))
  );
  const table = page.getByRole('table');
  const handle = table.getByRole('separator').first();
  const min = Number(await handle.getAttribute('aria-valuemin'));
  const max = Number(await handle.getAttribute('aria-valuemax'));
  const current = Number(await handle.getAttribute('aria-valuenow'));
  expect(min).toBeGreaterThan(0);
  expect(max).toBeGreaterThan(current);
  const header = table.locator('th:has([role=separator])').first();
  const expectWidth = async (width: number) => {
    await expect(handle).toHaveAttribute('aria-valuenow', String(width));
    // Check the rendered column as well as the handle after Ant lays out the row.
    await expect.poll(async () => Math.abs((await rect(header)).width - width)).toBeLessThanOrEqual(1);
  };
  const box = await rect(handle);
  await page.mouse.move(box.x + box.width / 2, box.center);
  await page.mouse.down();
  await page.mouse.move(box.x + 1800, box.center, { steps: 8 });
  await page.mouse.up();
  await expectWidth(max);
  await handle.press('ArrowRight');
  await expectWidth(max);
  await handle.press('Home');
  await handle.press('ArrowLeft');
  await expectWidth(min);
  await expect(table.locator(rows)).toContainText(name);
  await handle.press('End');
  await expectWidth(max);
  const neighbour = table.getByRole('separator').nth(1);
  expect(Number(await neighbour.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(
    Number(await neighbour.getAttribute('aria-valuemin'))
  );
  await resize(page, 390, 844);
  await expect(table.locator(rows)).toContainText(name);
  await resize(page, 1331);
  await expect(handle).toHaveAttribute('aria-valuenow', String(max));
});

test('search and clear restore the row, column keyboard controls and the detail shortcut', async ({ page }) => {
  const gate = responseGate();
  await openVisualPage(page, 'monitors', 'en-US', 'default', async () => {
    await installMonitorHistory(page);
    await page.route(endpoint, async route => {
      const search = new URL(route.request().url()).searchParams.get('search');
      if (!search) return route.fallback();
      await gate.pending;
      return sendPage(route, []);
    });
  });
  const bar = page.getByRole('search');
  const input = bar.getByRole('textbox').first();
  const clear = bar.getByRole('button', { name: 'Clear filters' });
  const view = page.locator('tr[data-row-key="7"]').getByRole('button', { name: 'View', exact: true });
  const handle = page.getByRole('table').getByRole('separator').first();
  const width = Number(await handle.getAttribute('aria-valuenow'));
  await handle.press('ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow', String(width + 16));
  await handle.press('Shift+ArrowLeft');
  await expect(handle).toHaveAttribute(
    'aria-valuenow',
    String(Math.max(width - 48, Number(await handle.getAttribute('aria-valuemin'))))
  );
  await expect(clear).toBeDisabled();
  const query = '跨区域订单结算 no-match';
  const pending = page.waitForRequest(r => {
    const u = new URL(r.url());
    return u.pathname === '/api/monitors' && u.searchParams.get('search') === query;
  });
  try {
    await input.fill(query);
    await input.press('Enter');
    await pending;
    await expect(input).toHaveValue(query);
    await expect(view).toBeHidden();
  } finally {
    gate.release();
  }
  await expect(page.locator('main [data-state="no-match"]')).toBeVisible();
  await expect(clear).toBeEnabled();
  await clear.press('Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await focusIssues(clear)).toEqual([]);
  await clear.press('Enter');
  await expect(input).toHaveValue('');
  await expect(clear).toBeDisabled();
  await view.press('Enter');
  await expect(page).toHaveURL(/\/monitors\/7(?:\?|$)/u);
  await expect(page.getByRole('heading', { name: 'Example' })).toBeVisible();
});

for (const theme of ['default', 'dark'] as const) {
  test('monitor content edges, accessible hints and filter heights in ' + theme, async ({ page }) => {
    await openVisualPage(page, 'monitors', 'en-US', theme);
    const bar = page.getByRole('search');
    const header = page.locator('[data-hb-operational-page-header]');
    const title = header.getByRole('heading');
    const table = page.locator('.ant-table-wrapper');
    await checkActionSurface(header);
    await checkFieldHints(bar, theme);
    const query = bar.getByRole('button', { name: 'Query', exact: true });
    const view = table.getByRole('button', { name: 'View', exact: true });
    for (const action of [query, view]) {
      await checkLegibility(action);
      await action.first().hover();
      await settleVisualPage(page);
      await checkLegibility(action.first());
    }
    await title.hover();
    for (const width of [1331, 900, 390]) {
      await resize(page, width);
      const edge = await rect(bar);
      const text = await rect(title);
      const result = await rect(table);
      expect(Math.abs(edge.x - text.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(result.x - edge.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(result.right - edge.right)).toBeLessThanOrEqual(1);
      expect(Math.abs(edge.y - (await rect(header)).bottom - tokens.length['space-2'])).toBeLessThanOrEqual(1);
      expect(Math.abs(result.y - edge.bottom - tokens.length['space-3'])).toBeLessThanOrEqual(1);
      const controls = bar.locator('.ant-input-affix-wrapper:visible,.ant-select:visible,button.ant-btn:visible');
      expect(await controls.count()).toBeGreaterThanOrEqual(6);
      for (const control of await controls.all()) {
        const h = width < 700 ? tokens.length['control-height-touch'] : tokens.length['control-height-regular'];
        expect(Math.abs((await rect(control)).height - h)).toBeLessThanOrEqual(1);
      }
      await settleVisualPage(page);
      await expectReachable(bar.getByRole('button', { name: 'Refresh' }));
    }
  });
}

test('clearing a field keeps the other monitor filter draft separate from the active query', async ({ page }) => {
  await prepareVisualPage(page, 'monitors', 'zh-CN');
  const reads: URLSearchParams[] = [];
  await page.route(endpoint, route => {
    reads.push(new URL(route.request().url()).searchParams);
    return sendPage(route, [monitor(7)]);
  });
  await page.goto('/monitors?search=checkout&app=website&status=1&labels=env%3Ademo&sort=name&order=asc&pageSize=20');
  const bar = page.getByRole('search');
  const fields = bar.getByRole('textbox');
  await expect(page.locator('tr[data-row-key="7"]')).toBeVisible();
  await expect(fields.first()).toHaveValue('checkout');
  await fields.last().fill('env:pending');
  const clear = (i: number) =>
    bar
      .locator('.ant-input-affix-wrapper')
      .filter({ has: page.getByRole('textbox') })
      .nth(i)
      .locator('.ant-input-clear-icon')
      .click();
  await clear(0);
  await expect(fields.first()).toHaveValue('');
  await expect(fields.last()).toHaveValue('env:pending');
  await expect(page).toHaveURL(url => !url.searchParams.has('search') && url.searchParams.get('labels') === 'env:demo');
  await expect.poll(() => reads.length).toBe(2);
  await clear(1);
  await expect(page).toHaveURL(url => !url.searchParams.has('labels') && url.searchParams.get('sort') === 'name');
  await expect.poll(() => reads.length).toBe(3);
  expect(reads.some(q => q.toString().includes('pending'))).toBe(false);
  for (const url of reads) expect(url.get('app')).toBe('website');
});

test('the interval under the monitor footer can be reached by pointer and keyboard in Chinese', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openVisualPage(page, 'monitor-edit', 'zh-CN');
  const interval = page.getByRole('spinbutton', { name: '采集间隔（秒）' });
  const actions = page.locator('[data-hb-operational-form-actions]');
  await expect(interval).toHaveCount(1);
  const initial = await page.evaluate(() => window.scrollY);
  const report = await inspectGeometry(page);
  expect(report.issues).toEqual([]);
  expect(await page.evaluate(() => window.scrollY)).toBe(initial);
  await interval.focus();
  await page.keyboard.press('Shift+Tab');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.keyboard.press('Tab');
  await expect(interval).toBeFocused();
  await expectReachable(interval);
  expect((await rect(interval)).bottom).toBeLessThanOrEqual((await rect(actions)).y);
  await interval.click();
  await expect(interval).toBeFocused();
});

for (const [width, height] of [
  [1331, 570],
  [900, 540],
  [390, 600]
] as const) {
  test('monitor edit actions stay on screen while the document scrolls at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openVisualPage(page, 'monitor-edit', 'en-US');
    const actions = page.locator('[data-hb-operational-form-actions]');
    const save = actions.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeGreaterThan(55);
    const host = page.getByPlaceholder('example.test');
    await host.focus();
    await page.keyboard.press('Tab');
    const next = page.locator('input:focus');
    await expect(next).toHaveCount(1);
    await expectReachable(next);
    const focused = await rect(next);
    expect(focused.bottom).toBeLessThanOrEqual((await rect(actions)).y);
    for (const fraction of [0, 0.5, 1]) {
      await page.evaluate(
        n => window.scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * n, behavior: 'instant' }),
        fraction
      );
      await settleVisualPage(page);
      await expectReachable(save);
      const box = await rect(actions);
      expect(box.bottom).toBeLessThanOrEqual(height + 1);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
    await save.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(actions.locator('button:focus')).toHaveCount(1);
    await expectReachable(actions.locator('button:focus'));
  });
}

for (const [width, height] of [
  [1331, 570],
  [390, 600]
] as const) {
  test(
    'monitor command band follows document scrolling without horizontal page scroll at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height });
      const data = Array.from({ length: 30 }, (_, i) => monitor(i + 1, 'checkout-service-' + String(i + 1).repeat(16)));
      await openVisualPage(page, 'monitors', 'en-US', 'default', () =>
        page.route(endpoint, route => sendPage(route, data))
      );
      const toolbar = page.locator('[data-monitor-sticky-toolbar]');
      const input = page.getByRole('search').getByRole('textbox').first();
      await expect(page.locator(rows).first()).toBeVisible();
      const initial = await rect(toolbar);
      await page.evaluate(() =>
        window.scrollTo({
          top: Math.min(300, document.documentElement.scrollHeight - innerHeight),
          behavior: 'instant'
        })
      );
      await settleVisualPage(page);
      expect(await page.evaluate(() => scrollY)).toBeGreaterThan(40);
      const stuck = await rect(toolbar);
      expect(stuck.y).toBeGreaterThanOrEqual(0);
      expect(Math.abs(stuck.y - initial.y)).toBeLessThanOrEqual(1);
      expect(stuck.bottom).toBeLessThan(height - 40);
      await input.focus();
      await expectReachable(input);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
  );
}
