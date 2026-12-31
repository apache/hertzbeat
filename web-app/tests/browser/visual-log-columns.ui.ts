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
import { expectReachable, rect, resize } from './visual-interactions';
import { openVisualPage, settleVisualPage } from './visual-page';

async function expectTracks(grid: Locator) {
  const headers = grid.getByRole('columnheader');
  const row = grid.locator('[data-log-index="0"]').first();
  const cells = row.getByRole('gridcell');
  await expect(cells).toHaveCount(await headers.count());
  for (let i = 0; i < (await headers.count()); i++) {
    const header = await rect(headers.nth(i));
    const cell = await rect(cells.nth(i));
    expect(Math.abs(header.x - cell.x), 'left edge of column ' + String(i)).toBeLessThanOrEqual(1);
    expect(Math.abs(header.right - cell.right), 'right edge of column ' + String(i)).toBeLessThanOrEqual(1);
  }
}

for (const width of [1331, 390]) {
  test('log column widths and order follow the grid at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await openVisualPage(page, 'explore-logs', 'en-US');
    const grid = page.locator('[role="grid"][data-custom-columns="true"]');
    const headers = grid.getByRole('columnheader');
    const time = grid.locator(`[data-log-column-id='["time"]']`);
    await expect(time).toHaveAttribute('aria-colindex', '1');
    await expectTracks(grid);
    await time.hover();
    const handle = time.locator('[data-column-resize]');
    await expectReachable(handle);
    const start = await rect(handle);
    const initial = await rect(time);
    await page.mouse.move(start.x + start.width / 2, start.center);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 + 40, start.center, { steps: 5 });
    await expect.poll(async () => (await rect(time)).width).toBe(initial.width + 40);
    await expectTracks(grid);
    await page.mouse.up();
    await expect(page).toHaveURL(/logView=/);
    await handle.focus();
    await handle.press('ArrowRight');
    await expect.poll(async () => (await rect(time)).width).toBe(initial.width + 56);
    const move = time.locator('[data-column-drag]');
    await move.focus();
    await move.press('ArrowRight');
    await expect(time).toHaveAttribute('aria-colindex', '2');
    await expect(headers.nth(1)).toHaveAttribute('data-log-column-id', '["time"]');
    await expectTracks(grid);
    const row = grid.locator('[data-log-index="0"]').first();
    const preferences = new URL(page.url()).searchParams.get('logView');
    await row.click();
    const inspector = page.getByRole('dialog', { name: 'Log details' });
    await expect(inspector).toBeFocused();
    if (width === 1331) {
      const toolbar = page.locator('[data-signal-result-toolbar]');
      const bounds = await rect(toolbar);
      await toolbar.click({ position: { x: 2, y: bounds.height - 2 } });
    } else await page.keyboard.press('Escape');
    await expect(inspector).toBeHidden();
    await expect(row).toBeFocused();
    expect(new URL(page.url()).searchParams.get('logView')).toBe(preferences);
    await page.reload();
    await expect(time).toHaveAttribute('aria-colindex', '2');
    await expect.poll(async () => (await rect(time)).width).toBe(initial.width + 56);
    await expectTracks(grid);
    await resize(page, width === 390 ? 1331 : 390);
    await expectTracks(grid);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const options = page.locator('[data-signal-result-toolbar]').getByRole('button', { name: 'Options', exact: true });
    await options.click();
    const inputs = page.getByRole('spinbutton');
    await expect(inputs).toHaveCount(await headers.count());
    await settleVisualPage(page, '[data-columns="true"]');
    await inputs.last().scrollIntoViewIfNeeded();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    const x = (await rect(inputs.first())).x;
    for (const input of await inputs.all()) {
      expect(Math.abs((await rect(input)).x - x), 'width inputs should share a left edge').toBeLessThanOrEqual(1);
      await input.scrollIntoViewIfNeeded();
      await expectReachable(input);
    }
    const saved = inputs.nth(1);
    await expect(saved).toHaveValue(String(initial.width + 56));
    await saved.fill('128');
    await saved.press('Enter');
    await expect.poll(async () => (await rect(time)).width).toBe(128);
    await expect(saved).toBeFocused();
    await saved.press('Escape');
    await expect(options).toBeFocused();
    await expect(options).toHaveAttribute('aria-expanded', 'false');
    await expect(inputs).toHaveCount(0);
    const sort = page.getByRole('button', { name: 'Sort Time', exact: true });
    await expect(sort).toHaveCount(1);
    await expect(time.getByRole('button', { name: 'Sort Time', exact: true })).toBeVisible();
  });
}
