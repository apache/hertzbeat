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

import { test, expect, type Page } from '@playwright/test';
import { liveLogRow } from './production-browser-support';
import { resize, expectReachable } from './visual-interactions';
import { openVisualPage } from './visual-page';

function fixtureRow(index: number, start: number, end: number) {
  const error = index < 24;
  const millis = (index < 48 ? end - 1000 : start + 6000) - index;
  return {
    ...liveLogRow((error ? 'dispatch failed ' : 'handled ') + String(index)),
    timeUnixNano: String(BigInt(millis) * 1000000n),
    severityNumber: error ? 17 : 9,
    severityText: error ? 'ERROR' : 'INFO',
    attributes: { zone: error ? 'west' : 'east' },
    resource: { 'service.name': 'checkout' },
    logRecordUid: 'insight-' + String(index)
  };
}

async function installRows(page: Page, totalElements: number) {
  let reads = 0;
  await page.route('**/api/logs/list?*', route => {
    const q = new URL(route.request().url()).searchParams;
    const from = Number(q.get('start')),
      to = Number(q.get('end'));
    const pageIndex = Number(q.get('pageIndex')),
      pageSize = Number(q.get('pageSize'));
    const offset = pageIndex * pageSize;
    if (pageSize === 1000) reads++;
    const content = Array.from({ length: Math.min(pageSize, totalElements - offset) }, (_, i) =>
      fixtureRow(i + offset, from, to)
    );
    const data = { pageIndex, pageSize, totalElements, content };
    return route.fulfill({ json: { code: 0, data, msg: null } });
  });
  await page.reload();
  return () => reads;
}

test('historical log insights show only recent pattern evidence and the relevant error cohort', async ({ page }) => {
  await openVisualPage(page, 'explore-logs', 'en-US');
  const reads = await installRows(page, 96);
  const result = page.locator('[data-explore-logs-region=result]');
  const summary = result.locator('summary').filter({ hasText: 'Log insights' });
  await expect(summary).toContainText('2 detected');
  expect(reads()).toBe(1);
  await summary.press('Enter');
  const pattern = result.getByRole('button', { name: 'dispatch failed ?', exact: true });
  await expect(pattern).toHaveAccessibleDescription(/New in the second half .*0 .* 24/u);
  await pattern.press('Enter');
  const detail = page.getByRole('dialog');
  await expect(detail.getByRole('button', { name: /^dispatch failed \d+$/u })).toHaveCount(24);
  await page.keyboard.press('Escape');
  await expect(pattern).toBeFocused();
  await resize(page, 390);
  const tag = result.getByRole('button', { name: '@zone = west', exact: true });
  await tag.scrollIntoViewIfNeeded();
  await expectReachable(tag);
  await tag.click();
  await expect(detail.getByText(/Most frequent error pattern .*dispatch failed/u)).toBeVisible();
  await expect(detail.getByRole('button', { name: /^handled /u })).toHaveCount(0);
  await detail.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(tag).toBeFocused();
});

test('large historical searches require explicit analysis and never read a partial comparison', async ({ page }) => {
  await openVisualPage(page, 'explore-logs', 'en-US');
  const reads = await installRows(page, 1001);
  const analyze = page.getByRole('button', { name: /Analyze all .* matching logs/u });
  await expect(analyze).toBeVisible();
  expect(reads()).toBe(0);
  await analyze.press('Enter');
  await expect(page.locator('summary').filter({ hasText: 'Log insights' })).toBeVisible();
  expect(reads()).toBe(2);
  const over = await installRows(page, 10001);
  await expect(page.getByText(/Log insights .*Narrow the query/u)).toBeVisible();
  await expect(analyze).toHaveCount(0);
  expect(over()).toBe(0);
});
