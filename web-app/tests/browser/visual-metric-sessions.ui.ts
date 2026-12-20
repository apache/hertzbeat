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

import { expect, test, type Locator, type Page } from '@playwright/test';
import { openMetric } from './production-metric-chart-fixture';
import { rect, resize } from './visual-interactions';
import { openVisualPage } from './visual-page';

const label = '支付工作区 · ' + '跨地域查询和重试次数'.repeat(6);
const rail = (page: Page) =>
  page.locator('aside').filter({ has: page.getByRole('button', { name: /query sessions/i }) });
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
async function action(page: Page, name: string, item: string) {
  const more = button(rail(page), 'Actions for ' + name);
  await more.focus();
  await more.press('Enter');
  const entry = page.getByRole('menuitem', { name: item, exact: true });
  await expect(entry).toBeVisible();
  if (item === 'Rename session') await entry.press('Enter');
  else await entry.click();
}
test('query sessions keep independent IDs, exact shares and keyboard access when resized', async ({ page }) => {
  await openMetric(page);
  const history = rail(page);
  const first = history.getByRole('button', { name: /^Actions for .*test_water_level/ });
  await expect(first).toHaveCount(1);
  const name = (await first.getAttribute('aria-label'))!.slice('Actions for '.length);
  await action(page, name, 'Rename session');
  const rename = history.getByRole('textbox', { name: 'Session name' });
  await rename.fill(label);
  await rename.press('Enter');
  await expect(button(history, 'Actions for ' + label)).toBeFocused();
  await action(page, label, 'Pin session');
  await expect(history.getByRole('heading', { name: 'Pinned' })).toBeVisible();
  await action(page, label, 'Duplicate session');
  const copy = 'Copy of ' + label;
  await expect(button(history, copy)).toHaveAttribute('aria-current', 'true');
  await page.reload();
  await expect(button(history, copy)).toHaveAttribute('aria-current', 'true');
  await expect(button(history, label)).toBeVisible();
  const search = history.getByRole('textbox', { name: 'Search queries' });
  await search.fill('test_water_level');
  await expect(button(history, copy)).toBeVisible();
  await search.fill('unrelated');
  await expect(button(history, label)).toHaveCount(0);
  await search.clear();
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('Permission denied')) }
    })
  );
  await action(page, copy, 'Copy session link');
  const share = page.getByRole('textbox', { name: 'Copy session link' });
  const params = new URL(await share.inputValue()).searchParams;
  expect(params.get('query')).toBe('test_water_level');
  expect(params.get('start')).toBe('1750000000000');
  expect(params.get('end')).toBe('1750000060000');
  expect(params.has('metricSession')).toBe(false);
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  for (const width of [1331, 390, 900]) {
    await resize(page, width);
    const start = await rect(button(history, 'New query'));
    const field = await rect(history.locator('.ant-input-affix-wrapper'));
    expect(Math.abs(start.height - field.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(start.x - field.x)).toBeLessThanOrEqual(1);
    expect(field.y - start.bottom).toBeGreaterThanOrEqual(7);
    const toggleBox = await rect(button(history, 'Collapse query sessions'));
    const submit = await rect(page.getByRole('button', { name: 'Query', exact: true }));
    expect(Math.abs(start.height - submit.height)).toBeLessThanOrEqual(1);
    if (width > 768) {
      const heading = await rect(page.locator('[data-metric-global-scope]'));
      expect(Math.abs(toggleBox.center - heading.center)).toBeLessThanOrEqual(1);
      if (width === 1331) {
        const scope = await rect(page.locator('[data-signal-query-row] input:visible').first());
        expect(Math.abs(toggleBox.center - scope.center)).toBeLessThanOrEqual(1);
        expect(Math.abs(toggleBox.center - submit.center)).toBeLessThanOrEqual(1);
      }
    }
    expect(await history.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await button(history, 'Collapse query sessions').press('Enter');
    await expect(search).toBeHidden();
    const toggle = button(history, 'Expand query sessions');
    await expect(toggle).toBeFocused();
    await toggle.press('Space');
    await expect(search).toBeVisible();
  }
  await action(page, copy, 'Remove from history');
  await expect(button(history, copy)).toHaveCount(0);
  await expect(button(history, label)).toBeVisible();
  await button(history, label).click();
  await expect(button(history, label)).toHaveAttribute('aria-current', 'true');
});

test('a Chinese catalog draft needs confirmation before starting another session', async ({ page }) => {
  await openVisualPage(page, 'explore-metrics', 'zh-CN');
  const metric = page.locator('input[data-metric-plan-ref]').first();
  await metric.fill('http_requests_total');
  await metric.press('Escape');
  const start = page.getByRole('button', { name: '新建查询', exact: true });
  await start.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /取\s*消/ }).click();
  await expect(metric).toHaveValue('http_requests_total');
  await start.click();
  await dialog.getByRole('button', { name: /确\s*定/ }).click();
  await expect(metric).toHaveValue('');
  await expect(page.locator('[data-metric-sessions] aside time')).toHaveCount(0);
});

test('a new session survives an applied query and stays local to its operator workspace', async ({ page }) => {
  await openMetric(page);
  const history = rail(page);
  const visits = history.locator('time');
  await expect(visits).toHaveCount(1);
  await button(history, 'New query').click();
  const metric = page.locator('input[data-metric-plan-ref]').first();
  await expect(metric).toHaveValue('');
  await metric.fill('test_water_level');
  await metric.press('Escape');
  const query = page.getByRole('button', { name: 'Query', exact: true });
  await query.click();
  await expect(visits).toHaveCount(2);
  await expect(history.locator('[aria-current=true]')).toHaveCount(1);
  await page.reload();
  await expect(visits).toHaveCount(2);
  await button(history, 'New query').click();
  await expect(metric).toHaveValue('');
  await page.route('**/api/ingestion/otlp/metrics/console?*', route =>
    route.fulfill({ status: 403, json: { code: 403, data: null, msg: 'forbidden' } })
  );
  await metric.fill('private_metric');
  await metric.press('Escape');
  const denied = page.waitForResponse(r => r.url().includes('/metrics/console?') && r.status() === 403);
  await query.click();
  await denied;
  await expect(history.getByText(/private_metric/)).toHaveCount(0);
  await expect(visits).toHaveCount(2);
  await page.route('**/api/ui/session', route =>
    route.fulfill({
      json: {
        code: 0,
        msg: null,
        data: { authenticated: true, username: 'operator', roles: ['admin'], workspaceId: 'second', expiresAt: null }
      }
    })
  );
  await page.goto('/explore?signal=metrics');
  await expect(button(history, 'New query')).toBeVisible();
  await expect(visits).toHaveCount(0);
  await page.unroute('**/api/ui/session');
  await page.reload();
  await expect(visits).toHaveCount(2);
});
