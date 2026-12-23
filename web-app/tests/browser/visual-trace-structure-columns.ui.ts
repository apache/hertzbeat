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
import { rect, resize } from './visual-interactions';
import { traceListRows } from './production-workbench-layout-fixtures';

test('structure list keeps column edits local and separate from the main trace list', async ({ page }) => {
  await openVisualPage(page, 'explore-traces', 'en-US');
  const plain = page.url();
  const grid = page.locator('[data-trace-results] [role=grid]');
  const handle = grid.locator('[data-column-drag=traceName]');
  const header = handle.locator('xpath=ancestor::*[@role="columnheader"][1]');
  const first = grid.getByRole('columnheader').first();
  await expect(first.locator('[data-column-drag]')).toHaveAttribute('data-column-drag', 'traceName');
  const width = (await rect(header)).width;
  const requests: URL[] = [];
  await page.route('**/api/traces/structure?*', route => {
    requests.push(new URL(route.request().url()));
    return route.fulfill({
      json: {
        code: 0,
        data: {
          content: traceListRows(),
          totalElements: 1,
          totalPages: 1,
          number: 0,
          size: 20,
          query: { sort: 'newest', coverage: 'bounded', rowLimit: 100, truncated: true }
        }
      }
    });
  });
  const url = new URL(plain);
  const clause = { serviceName: 'checkout', operationName: null, status: null };
  url.searchParams.set(
    'traceStructure',
    JSON.stringify({
      version: 1,
      a: clause,
      b: { ...clause, serviceName: 'payment' },
      relation: 'direct'
    })
  );
  await page.goto(url.toString());
  await expect(grid).toBeVisible();
  const applied = page.url();
  expect([...new URL(applied).searchParams].sort()).toEqual([...url.searchParams].sort());
  await expect(page.getByText(/Sorted within 100 retrieved rows/)).toBeVisible();
  await expect(
    page.getByText('More spans exist beyond this scan. Counts and empty results may be incomplete.')
  ).toBeVisible();
  await expect(handle).toHaveCount(1);
  const resizeHandle = header.locator('[data-column-resize]');
  await resizeHandle.press('Home');
  await expect.poll(async () => (await rect(header)).width).toBe(64);
  await resizeHandle.press('ArrowRight');
  await expect.poll(async () => (await rect(header)).width).toBe(80);
  await handle.press('ArrowRight');
  const second = grid.getByRole('columnheader').nth(1);
  await expect(second.locator('[data-column-drag]')).toHaveAttribute('data-column-drag', 'traceName');
  await expect(page).toHaveURL(applied);
  expect(requests).toHaveLength(1);
  expect(requests[0].searchParams.get('bServiceName')).toBe('payment');
  await page.reload();
  await expect(second.locator('[data-column-drag]')).toHaveAttribute('data-column-drag', 'traceName');
  await expect.poll(async () => (await rect(header)).width).toBe(80);
  for (const size of [390, 1331]) {
    await resize(page, size);
    await expect(handle).toBeAttached();
    await expect(page).toHaveURL(applied);
  }
  await page.goto(plain);
  await expect(first.locator('[data-column-drag]')).toHaveAttribute('data-column-drag', 'traceName');
  await settleVisualPage(page);
  expect((await rect(header)).width).toBeCloseTo(width, 0);
});
