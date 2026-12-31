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
import { liveLogRow } from './production-browser-support';
import { prepareVisualPage, readyVisualPage } from './visual-page';

test('current-page downloads use the displayed page, fixed window and exact record identity', async ({ page }) => {
  const missing = await prepareVisualPage(page, 'explore-logs', 'en-US');
  const reads: URL[] = [];
  const timeUnixNano = '1796637900000000123';
  const logRecordUid = 'checkout-page-3';
  const row = { ...liveLogRow('checkout success'), timeUnixNano, logRecordUid };
  await page.route('**/api/logs/list?*', route => {
    const url = new URL(route.request().url());
    const pageSize = Number(url.searchParams.get('pageSize'));
    if (pageSize === 1000 && url.searchParams.get('pageIndex') === '0') {
      // Insights sample the entire window independently of the displayed page.
      const content = Array.from({ length: 41 }, (_, index) => ({
        ...row,
        logRecordUid: index === 40 ? logRecordUid : 'record-' + index
      }));
      return route.fulfill({
        json: { code: 0, data: { content, pageIndex: 0, pageSize, totalElements: content.length } }
      });
    }
    reads.push(url);
    return route.fulfill({
      json: { code: 0, data: { content: [row], pageSize, totalElements: pageSize * 2 + 1, pageIndex: 2 } }
    });
  });
  await page.goto(
    '/explore?signal=logs&timeRange=last-30m&start=1796637600000&end=1796639400000&searchSyntax=structured-v1&page=2'
  );
  await readyVisualPage(page, 'explore-logs');
  const trigger = page.getByRole('button', { name: 'Export', exact: true });
  for (const format of ['CSV', 'Source JSON']) {
    await trigger.click();
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: 'Current page · ' + format, exact: true }).click()
    ]);
    const csv = format === 'CSV';
    expect(file.suggestedFilename()).toBe('hertzbeat-logs-page-3.' + (csv ? 'csv' : 'json'));
    const text = await readFile(await file.path(), 'utf8');
    if (csv) expect(text).toContain(`"${logRecordUid}","'${timeUnixNano}"`);
    else
      expect(JSON.parse(text)).toMatchObject([
        { code: 0, data: { pageIndex: 2, content: [{ logRecordUid, timeUnixNano }] } }
      ]);
  }
  expect(reads).toHaveLength(3);
  for (const { searchParams } of reads) {
    expect(searchParams.get('pageIndex')).toBe('2');
    expect(searchParams.get('pageSize')).toBe('20');
    expect(searchParams.get('start')).toBe('1796637600000');
    expect(searchParams.get('end')).toBe('1796639400000');
  }
  expect([...missing]).toEqual([]);
});
