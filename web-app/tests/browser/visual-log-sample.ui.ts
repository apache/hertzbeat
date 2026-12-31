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
import { expect, test } from '@playwright/test';
import { expectReachable, rect, resize } from './visual-interactions';
import { openVisualPage } from './visual-page';

test('calculated log samples have one toolbar and export only the rows shown', async ({ page }) => {
  await openVisualPage(page, 'explore-logs', 'en-US');
  const url = new URL(page.url());
  const field = {
    version: 1,
    kind: 'extract',
    name: 'result',
    source: 'body',
    before: 'Controlled ',
    after: ' detail'
  };
  url.searchParams.set('logAggregation', 'calculated');
  url.searchParams.set('logCalculated', JSON.stringify(field));
  await page.goto(url.toString());
  const region = page.locator('[data-explore-logs-region=result]');
  const toggle = region.locator('button:has([data-facet-toggle-label])');
  const toolbar = region.locator('[data-signal-result-toolbar]');
  const download = toolbar.getByRole('button', { name: 'Export', exact: true });
  await expect(region.getByRole('cell', { name: 'log', exact: true })).toBeVisible();
  await expect(toolbar).toHaveCount(1);
  await expect(toggle).toHaveCount(1);
  const expanded = await toggle.getAttribute('aria-expanded');
  await toggle.press('Enter');
  await expect(toggle).not.toHaveAttribute('aria-expanded', expanded!);
  await expect(toggle).toBeFocused();
  for (const width of [1331, 390]) {
    await resize(page, width);
    await download.scrollIntoViewIfNeeded();
    await expectReachable(download);
    const button = await rect(download);
    const row = await rect(toolbar);
    expect(button.right).toBeLessThanOrEqual(row.right + 1);
    await download.click();
    const items = page.getByRole('menuitem');
    await expect(items).toHaveCount(2);
    const label = width === 390 ? 'CSV' : 'Source JSON';
    const action = page.getByRole('menuitem', { name: 'Current sample · ' + label, exact: true });
    await expectReachable(action);
    const [file] = await Promise.all([page.waitForEvent('download'), action.click()]);
    const body = await readFile(await file.path(), 'utf8');
    if (width === 390) {
      expect(file.suggestedFilename()).toBe('hertzbeat-logs-calculated-sample.csv');
      expect(body).toContain('"Controlled log detail spacing evidence","log"');
    } else {
      expect(file.suggestedFilename()).toBe('hertzbeat-logs-calculated-sample.json');
      expect(JSON.parse(body)).toMatchObject({ field, matchingTotal: 1, sampled: 1, rows: [{ value: 'log' }] });
    }
  }
});
