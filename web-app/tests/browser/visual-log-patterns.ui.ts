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

import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { z } from 'zod';
import { liveLogRow } from './production-browser-support';
import { inspectGeometry } from './visual-geometry';
import { expectReachable, rect, resize } from './visual-interactions';
import { openVisualPage } from './visual-page';

const sample = z.object({
  total: z.number(),
  sampled: z.number(),
  filter: z.string(),
  patterns: z.array(z.object({ members: z.array(z.object({ logRecordUid: z.string(), timeUnixNano: z.string() })) }))
});
const region = (page: Page) => page.locator('[data-explore-logs-region=result]');
async function download(page: Page, name: string) {
  const button = region(page).getByRole('button', { name: 'Export', exact: true });
  await button.scrollIntoViewIfNeeded();
  await expectReachable(button);
  await button.click();
  const menu = page.getByRole('menuitem', { name, exact: true });
  const [file] = await Promise.all([page.waitForEvent('download'), menu.click()]);
  return readFile(await file.path(), 'utf8');
}

test('pattern exports distinguish this page, all filtered groups and no matches', async ({ page }) => {
  await openVisualPage(page, 'explore-patterns', 'en-US');
  const result = region(page);
  await expect(result.locator('[data-facet-toggle-label]')).toHaveCount(1);
  const rare = result.getByRole('button', { name: 'Rarest first' });
  expect((await inspectGeometry(page)).issues).toEqual([]);
  const search = result.getByRole('textbox', { name: 'Find a pattern' });
  await rare.press('Enter');
  await expect(rare).toHaveAttribute('aria-pressed', 'true');
  expect(Math.abs((await rect(rare)).center - (await rect(search)).center)).toBeLessThanOrEqual(1);
  expect(Math.abs((await rect(rare)).height - (await rect(search)).height)).toBeLessThanOrEqual(1);
  const table = result.locator('table').first();
  expect((await rect(table)).y - (await rect(search)).bottom).toBeGreaterThanOrEqual(7);
  await result.getByRole('button', { name: 'Next page' }).click();
  await expect(result.getByText('Page 2 of 2')).toBeVisible();
  const single = sample.parse(JSON.parse(await download(page, 'Current page · Source JSON')));
  expect(single.patterns).toHaveLength(1);
  expect(single.patterns[0].members).toEqual([
    { logRecordUid: 'controlled-pattern-0', timeUnixNano: expect.stringMatching(/^\d{19}$/u) }
  ]);
  await search.fill('checkout1');
  await expect(result.locator('table tbody tr')).toHaveCount(11);
  const filtered = sample.parse(JSON.parse(await download(page, 'All matching sampled patterns · Source JSON')));
  expect(filtered).toMatchObject({ total: 51, sampled: 51, filter: 'checkout1' });
  expect(filtered.patterns).toHaveLength(11);
  await resize(page, 390);
  const csv = await download(page, 'All matching sampled patterns · CSV');
  expect(csv.trim().split('\n')).toHaveLength(12);
  expect(csv).not.toContain('checkout2');
  await search.fill('not found');
  await expect(result.getByRole('button', { name: 'Export', exact: true })).toHaveCount(0);
  await search.clear();
  await expect(result.getByText('Page 1 of 2')).toBeVisible();
});

async function installOrders(page: Page) {
  await page.route('**/api/logs/list?*', route => {
    const size = Number(new URL(route.request().url()).searchParams.get('pageSize'));
    const content = ['paid', 'pending', 'paid'].map((value, index) => ({
      ...liveLogRow('order ' + String(index + 1) + ' status=' + value),
      timeUnixNano: String(1787040000000000000n - BigInt(index)),
      attributes: { event: 'payment ' + String(index + 1) },
      resource: { 'service.name': 'checkout' },
      logRecordUid: 'order-' + String(index + 1)
    }));
    return route.fulfill({
      json: { code: 0, data: { content, totalElements: content.length, pageIndex: 0, pageSize: size }, msg: null }
    });
  });
  await page.reload();
}

test('variable choice filters only matching members and restores keyboard focus', async ({ page }) => {
  await openVisualPage(page, 'explore-patterns', 'en-US');
  await installOrders(page);
  const result = region(page);
  const open = result.getByRole('button', { name: /order .*status/ });
  await open.locator('mark').nth(1).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Variable 2' })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'paid', exact: true }).press('Enter');
  await expect(dialog.getByRole('button', { name: /^order / })).toHaveCount(2);
  await expect(dialog.getByText(/order 2 status=pending/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await resize(page, 390);
  await open.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Variable 1' })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Back to patterns' }).click();
  await expect(open).toBeFocused();
  const field = result.getByRole('combobox', { name: 'Cluster on' });
  await field.fill('@event');
  await field.press('Enter');
  await expect(result.getByRole('button', { name: /payment/ })).toBeVisible();
  await expect(open).toHaveCount(0);
});
