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

import { expect, test } from '@playwright/test';
import { responseGate } from './visual-interactions';
import { openVisualPage } from './visual-page';

test('a stalled span refresh releases the query after 30 seconds and keyboard retry succeeds', async ({ page }) => {
  // Native AbortSignal.timeout uses elapsed time even with a fixed date for the dataset.
  test.setTimeout(50_000);
  await openVisualPage(page, 'explore-spans', 'en-US');
  const summary = page.locator('[data-signal-result-summary]');
  const retry = page
    .locator('[data-trace-results]')
    .getByRole('alert')
    .getByRole('button', { name: /retry|try again/i });
  await expect(summary).toBeVisible();
  const hold = responseGate();
  const request = page.waitForRequest('**/api/traces/spans**');
  await page.route(
    '**/api/traces/spans**',
    async route => {
      await hold.pending;
      await route.abort();
    },
    { times: 1 }
  );
  try {
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await request;
    const start = performance.now();
    await expect(summary).toHaveCount(0);
    await expect(retry).toBeVisible({ timeout: 36_000 });
    expect(performance.now() - start).toBeGreaterThan(28_000);
  } finally {
    hold.release();
  }
  await retry.press('Enter');
  await expect(summary).toBeVisible();
  await expect(retry).toBeHidden();
});

test('a browser without AbortSignal.any still loads and refreshes a finite request', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(AbortSignal, 'any', { configurable: true, value: undefined }));
  await openVisualPage(page, 'explore-spans', 'en-US');
  const summary = page.locator('[data-signal-result-summary]');
  await expect(summary).toBeVisible();
  const reply = page.waitForResponse('**/api/traces/spans**');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  expect((await reply).ok()).toBe(true);
  await expect(summary).toBeVisible();
});
