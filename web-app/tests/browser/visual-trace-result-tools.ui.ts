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
import { expectReachable, rect, resize } from './visual-interactions';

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
    for (const width of [1331, 900, 701, 700, 390]) {
      await resize(page, width);
      const summary = await rect(bar.locator('[data-signal-result-summary]'));
      const actions = await Promise.all((await commands.all()).map(rect));
      for (const action of actions)
        expect(Math.abs(summary.center - action.center), String(width)).toBeLessThanOrEqual(1);
      expect(Math.abs(actions[2].x - actions[1].right - 8)).toBeLessThanOrEqual(1);
      expect(await bar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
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
