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
import { installMissingSpan } from './production-workbench-layout-fixtures';
import { prepareVisualPage, readyVisualPage } from './visual-page';

for (const throughTrace of [false, true]) {
  test(
    'restores a log record after ' + (throughTrace ? 'investigating its trace' : 'reading its details'),
    async ({ page }) => {
      const missing = await prepareVisualPage(page, 'explore-logs', 'en-US');
      await page.goto(
        '/explore?signal=logs&timeRange=last-30m&start=1796637600000&end=1796639400000&timeZone=UTC&searchSyntax=structured-v1'
      );
      await readyVisualPage(page, 'explore-logs');
      const row = page
        .locator('[data-log-index="0"]')
        .filter({ hasText: 'Controlled log detail spacing evidence' })
        .first();
      await expect(row).toBeVisible();
      const list = page.url();
      await row.press('Enter');
      await page.getByRole('button', { name: 'Investigate', exact: true }).click();
      await expect(page).toHaveURL(/logRecordUid=controlled-log-event/);
      const focusTrace = page.getByRole('button', { name: 'Focus trace', exact: true });
      await expect(focusTrace).toBeEnabled();
      if (throughTrace) {
        await focusTrace.click();
        await expect(page).toHaveURL(/signal=traces/);
        await expect(page.locator('[data-hertzbeat-gantt]')).toBeVisible();
        await expect(page.locator('[data-trace-selected-identity]')).toContainText('1000000000000008');
      }
      await page.getByRole('button', { name: 'Back to results', exact: true }).click();
      await expect(page).toHaveURL(list);
      await expect(row).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: 'Log details' })).toContainText(
        'Controlled log detail spacing evidence'
      );
      expect([...missing]).toEqual([]);
    }
  );
}

for (const via of ['trace', 'log'] as const) {
  test(
    'recovers an unavailable Span from a ' + via + ' without losing the window or the return address',
    async ({ page }) => {
      const missing = await prepareVisualPage(page, 'explore-logs', 'en-US');
      await installMissingSpan(page);
      const traceId = '0123456789abcdef0123456789abcdef';
      const range = 'timeRange=last-30m&start=1796637600000&end=1796639400000&timeZone=UTC';
      const origin =
        '/explore?signal=logs&timeRange=last-30m&searchSyntax=structured-v1&start=1796637600000&end=1796639400000&timeZone=UTC';
      const anchor =
        via === 'log' ? 'logRecordUid=controlled-log-event' : 'traceId=' + traceId + '&spanId=1000000000000008';
      const source = via === 'log' ? origin : '/explore?signal=traces&' + range;
      await page.goto(source + '&' + anchor + '&returnTo=' + encodeURIComponent(origin));
      const recover = page.getByRole('button', { name: 'View trace by ID', exact: true });
      await expect(recover).toBeEnabled();
      expect(new URL(page.url()).searchParams.get('returnTo')).toBe(origin);
      const request = page.waitForRequest(r => {
        const url = new URL(r.url());
        return url.pathname === '/api/traces/' + traceId && !url.searchParams.has('spanId');
      });
      await recover.press('Enter');
      const params = new URL((await request).url()).searchParams;
      expect(params.get('start')).toBe('1796637600000');
      expect(params.get('end')).toBe('1796639400000');
      await expect(page.locator('[data-hertzbeat-gantt]')).toBeVisible();
      const path = new URL(page.url()).searchParams;
      expect(path.get('traceId')).toBe(traceId);
      expect(path.get('returnTo')).toBe(origin);
      expect(path.has('spanId')).toBe(false);
      expect(path.has('logRecordUid')).toBe(false);
      await page.getByRole('button', { name: 'Back to results', exact: true }).click();
      await readyVisualPage(page, 'explore-logs');
      expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject(
        Object.fromEntries(new URL(origin, page.url()).searchParams)
      );
      expect([...missing]).toEqual([]);
    }
  );
}

for (const [locale, width] of [
  ['en-US', 1331],
  ['zh-CN', 390]
] as const) {
  test('keeps the selected log fields, JSON and copy consistent on a direct link in ' + locale, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const missing = await prepareVisualPage(page, 'explore-logs', locale);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/logs/context');
    await page.goto(
      '/explore?signal=logs&timeRange=last-30m&searchSyntax=structured-v1&logRecordUid=controlled-log-event&start=1796637600000&end=1796639400000&timeZone=UTC'
    );
    const payload = (await (await response).json()) as { data: { selectedLog: { log: Record<string, unknown> } } };
    const source = payload.data.selectedLog.log;
    const en = locale === 'en-US';
    const inspector = page.getByRole('region', { name: en ? 'Log details' : '日志详情', exact: true });
    const copies: string[] = [];
    await page.exposeFunction('storeRecordCopy', (value: string) => copies.push(value));
    await page.evaluate(() => {
      const writeText = (window as unknown as { storeRecordCopy: (value: string) => Promise<void> }).storeRecordCopy;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    });
    const field = inspector.locator('[data-field="resourceAttributes.service.name"]');
    await expect(field).toContainText('checkout');
    await expect(inspector.locator('[data-field="traceFlags"]')).toHaveCount(0);
    await expect(page.locator('[data-hertzbeat-gantt]')).toHaveCount(0);
    const search = inspector.getByRole('textbox', {
      name: en ? 'Search fields in this log' : '搜索此日志的字段名称或值'
    });
    await search.fill('checkout');
    await expect(field).toHaveAttribute('data-match', 'true');
    await inspector.getByRole('tab', { name: 'JSON' }).click();
    expect(JSON.parse((await inspector.locator('pre').textContent()) ?? '')).toEqual(source);
    const copy = inspector.getByRole('button', { name: en ? 'Copy log' : '复制日志' });
    await copy.press('Enter');
    await expect.poll(() => copies.length).toBe(1);
    expect(JSON.parse(copies[0])).toEqual(source);
    await inspector.getByRole('tab', { name: en ? 'Fields' : '字段' }).click();
    await expect(search).toHaveValue('checkout');
    expect(await inspector.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await page.getByText(en ? 'Trace preview' : '链路预览', { exact: true }).click();
    await expect(page.locator('[data-hertzbeat-gantt]')).toBeVisible();
    await expect(inspector.getByRole('button', { name: en ? 'Focus trace' : '聚焦链路' })).toBeEnabled();
    expect([...missing]).toEqual([]);
  });
}
