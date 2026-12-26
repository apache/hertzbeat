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
import { expectReachable, rect, resize } from './visual-interactions';
import { inspectGeometry } from './visual-geometry';
import { openVisualPage } from './visual-page';

function observeHistory(page: Page) {
  const reads: URLSearchParams[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/monitor/example/metric') reads.push(url.searchParams);
  });
  return reads;
}

async function nativeSamples(page: Page) {
  const calls: URLSearchParams[] = [];
  await page.route('**/api/signal/dashboard-monitors/7/samples?*', route => {
    const { searchParams } = new URL(route.request().url());
    calls.push(searchParams);
    const to = Number(searchParams.get('end'));
    const data = {
      monitor: { id: 7, app: 'website', name: 'Example' },
      unit: 'B',
      intervalSeconds: 60,
      result: {
        points: [
          { timestamp: to - 60000, value: 27, dimension: null },
          { timestamp: to - 30000, value: 42, dimension: null }
        ],
        truncated: false
      }
    };
    return route.fulfill({ json: { code: 0, data, msg: null } });
  });
  return calls;
}

test('the first dashboard sample uses the exact history window for every selected metric', async ({ page }) => {
  await openVisualPage(page, 'monitor-detail', 'en-US');
  expect((await inspectGeometry(page)).issues).toEqual([]);
  await page.clock.setFixedTime(new Date('2026-12-07T10:31:00Z'));
  const reads = observeHistory(page);
  const calls = await nativeSamples(page);
  const main = page.getByRole('main');
  const history = main.getByRole('tab', { name: 'History charts' });
  await history.press('Enter');
  const cards = main.locator('[data-history-overview-card]');
  await expect(cards).toHaveCount(3);
  await expect.poll(() => reads.length).toBe(3);
  const start = reads[0].get('start'),
    end = reads[0].get('end');
  expect(Number(end) - Number(start)).toBe(1800000);
  for (const q of reads) {
    expect(q.get('start')).toBe(start);
    expect(q.get('end')).toBe(end);
  }
  expect((await inspectGeometry(page)).issues).toEqual([]);
  const add = main.getByRole('button', { name: 'Add to dashboard', exact: true });
  const refresh = main.getByRole('button', { name: 'Refresh', exact: true }).first();
  expect(Math.abs((await rect(add)).center - (await rect(refresh)).center)).toBeLessThanOrEqual(1);
  await add.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Select all in Network' }).check();
  await expect(dialog.getByRole('checkbox', { name: 'Select all chartable metrics' })).toBeChecked({ checked: false });
  await expect(dialog.getByText('2 of 3 selected')).toBeVisible();
  await dialog.getByRole('button', { name: 'Choose a dashboard' }).click();
  const link = main.getByRole('link', { name: 'Return to source query' });
  await expect(link).toHaveAttribute('href', '/monitors/7?start=' + start + '&end=' + end + '&timeZone=UTC');
  await expect(main.getByText('Choose a dashboard for 2 panels')).toBeVisible();
  await main.getByRole('button', { name: 'Create dashboard from selection' }).click();
  await expect(main.getByRole('img', { name: /Network \/ (Received|Sent)/u })).toHaveCount(2);
  await expect.poll(() => new Set(calls.map(q => q.get('field'))).size).toBe(2);
  for (const q of calls) {
    expect(['received', 'sent']).toContain(q.get('field'));
    expect(q.get('group')).toBe('network');
    expect(q.get('start')).toBe(start);
    expect(q.get('end')).toBe(end);
  }
});

test('narrow monitor history leaves the batch picker and existing snapshot action reachable', async ({ page }) => {
  await openVisualPage(page, 'monitor-detail', 'en-US');
  const main = page.getByRole('main');
  await resize(page, 390);
  await main.getByRole('tab', { name: 'History charts' }).click();
  const add = main.getByRole('button', { name: 'Add to dashboard' });
  await add.scrollIntoViewIfNeeded();
  await expectReachable(add);
  await add.press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Select all chartable metrics' }).check();
  const choose = dialog.getByRole('button', { name: 'Choose a dashboard' });
  await expectReachable(choose);
  await choose.press('Escape');
  await expect(add).toBeFocused();
  await main.getByRole('tab', { name: 'Realtime' }).click();
  await page.goto('/monitors/7?metric=summary.responseTime&history=30m');
  const tray = main.locator('[data-monitor-history-tray]');
  const image = tray.getByRole('button', { name: 'Save chart image' });
  await expect(image).toBeEnabled();
  await image.scrollIntoViewIfNeeded();
  await expectReachable(image);
  const [file] = await Promise.all([page.waitForEvent('download'), image.click()]);
  expect(file.suggestedFilename()).toMatch(/\.png$/u);
  await expect(tray.getByRole('button', { name: 'Add to dashboard' })).toBeEnabled();
  await resize(page, 390);
});
