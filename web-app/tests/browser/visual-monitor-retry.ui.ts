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
import { prepareVisualPage } from './visual-page';

for (const width of [1331, 390]) {
  test('retry keeps other monitor groups intact at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await prepareVisualPage(page, 'monitor-detail', 'en-US');
    let summary = 0,
      network = 0,
      catalog = 0;
    await page.route('**/api/apps/website/define*', async route => {
      if (++catalog === 1) return route.fulfill({ status: 503, json: { code: 15, data: null } });
      await route.fallback();
    });
    await page.route('**/api/monitor/7/metrics/*', async route => {
      if (new URL(route.request().url()).pathname.endsWith('/summary')) {
        if (++summary === 1) return route.fulfill({ status: 503, json: { code: 15, data: null } });
      } else network++;
      await route.fallback();
    });
    await page.goto('/monitors/7?history=30m&returnTo=%2Fmonitors%3Fsearch%3Dcheckout');
    const header = page.locator('[data-hb-operational-page-header]');
    await expect(header.getByText('Available', { exact: true })).toBeVisible();
    await expect(header.getByRole('heading', { name: 'Example', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible();
    expect([summary, network, catalog]).toEqual([0, 0, 1]);
    await retry.press('Enter');
    const failed = page.locator('[data-monitor-group=summary]');
    const other = page.locator('[data-monitor-group=network]');
    const button = failed.getByRole('button', { name: 'Retry', exact: true });
    await expect(button).toBeVisible();
    await expect(failed.locator('[data-state]')).toHaveCSS('border-top-width', '0px');
    await expect(failed.locator('[data-state]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(other).toContainText('27');
    expect([summary, network, catalog]).toEqual([1, 1, 2]);
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport();
    await button.press('Enter');
    await expect(failed).toContainText('27');
    await expect(button).toHaveCount(0);
    await expect(other).toContainText('27');
    expect([summary, network, catalog]).toEqual([2, 1, 2]);
    expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/monitors?search=checkout');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
}

test('cancel monitor edit returns to the original search without sending a write', async ({ page }) => {
  await prepareVisualPage(page, 'monitor-edit', 'en-US');
  const writes: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/monitor') && request.method() !== 'GET') writes.push(request.method());
  });
  const target = '/monitors?search=checkout';
  await page.goto('/monitors/7/edit?returnTo=' + encodeURIComponent(target));
  await page.getByRole('button', { name: 'Cancel', exact: true }).first().press('Enter');
  await expect(page).toHaveURL(url => url.pathname === '/monitors' && url.searchParams.get('search') === 'checkout');
  expect(writes).toEqual([]);
});

test('a non-admin session cannot open monitoring details or reach metric operations', async ({ page }) => {
  await prepareVisualPage(page, 'monitor-detail', 'en-US');
  const requests: string[] = [];
  const readSession = page.waitForResponse(response => new URL(response.url()).pathname === '/api/ui/session');
  await page.route(/\/api\/ui\/session(?:\/refresh)?(?:\?|$)/u, route =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          authenticated: true,
          username: 'reader',
          roles: ['guest'],
          workspaceId: 'default',
          expiresAt: null
        },
        msg: null
      }
    })
  );
  page.on('request', request => {
    if (/^\/api\/(?:monitor|metrics)(?:\/|$)/u.test(new URL(request.url()).pathname)) requests.push(request.method());
  });
  await page.goto('/monitors/7');
  expect(await (await readSession).json()).toMatchObject({ data: { roles: ['guest'] } });
  await expect(page).toHaveURL(/\/passport\/login(?:\?|$)/u);
  await expect(page.locator('[data-monitor-group]')).toHaveCount(0);
  expect(requests).toEqual([]);
});

for (const width of [1331, 390]) {
  test('favorite and history failures retry only their own query at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await prepareVisualPage(page, 'monitor-detail', 'en-US');
    const reads: string[] = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (/^\/api\/(?:monitor\/7(?:\/metrics\/[^/]+)?|apps\/website\/define)$/u.test(path)) reads.push(path);
    });
    let favorites = 0,
      history = 0;
    const failure = { status: 400, json: { code: 10, data: null } };
    await page.route('**/api/metrics/favorite/7', route =>
      route.fulfill(++favorites === 1 ? failure : { json: { code: 0, data: ['summary'], msg: null } })
    );
    await page.route('**/api/monitor/example/metric?*', route =>
      ++history === 1 ? route.fulfill(failure) : route.fallback()
    );
    await page.goto('/monitors/7?metric=summary.responseTime&history=30m');
    const main = page.getByRole('main');
    const tray = main.locator('[data-monitor-history-tray]');
    const group = main.locator('[data-monitor-group=summary]');
    const other = main.locator('[data-monitor-group=network]');
    await expect(tray).toContainText('Metric history query failed');
    await expect(tray.locator('[data-state]')).toHaveCSS('border-top-width', '0px');
    await expect(tray.locator('[data-state]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(group).toContainText('27');
    await expect(other).toContainText('27');
    const saved = [...reads];
    expect(saved).toHaveLength(4);
    const search = main.getByRole('searchbox', { name: 'Search metrics' });
    await search.fill('summary');
    await main.getByRole('radio', { name: 'Favorites', exact: true }).press('Space');
    const notice = main.getByRole('alert').filter({ hasText: 'Favorites failed to load' });
    await expect(notice).toHaveCount(1);
    await expect(main.getByText('No favorite metrics have been saved.')).toHaveCount(0);
    await notice.getByRole('button', { name: 'Retry' }).press('Enter');
    await expect(group).toContainText('27');
    await expect(main.getByRole('radio', { name: 'Favorites 1' })).toBeChecked();
    await expect(search).toHaveValue('summary');
    await expect(notice).toHaveCount(0);
    expect([favorites, history]).toEqual([2, 1]);
    expect(reads).toEqual(saved);
    await tray.getByRole('button', { name: 'Retry' }).press('Enter');
    await expect(tray.getByRole('button', { name: 'Refresh history' })).toBeVisible();
    await expect(tray).not.toContainText('Metric history query failed');
    await expect(tray.getByRole('img', { name: /Response Time/ })).toBeVisible();
    expect([favorites, history]).toEqual([2, 2]);
    expect(reads).toEqual(saved);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

for (const width of [1331, 390]) {
  test(
    'retry preserves native metrics across unavailable and partial signal evidence at ' + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 901 });
      await prepareVisualPage(page, 'monitor-detail', 'en-US');
      const windows: string[] = [];
      const groups: string[] = [];
      page.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (path.startsWith('/api/monitor/7/metrics/')) groups.push(path);
      });
      await page.route('**/api/monitor/7/investigation?*', route => {
        const { search, searchParams } = new URL(route.request().url());
        windows.push(search);
        if (windows.length === 1) return route.fulfill({ status: 503, json: { code: 15, data: null } });
        return route.fulfill({
          json: {
            code: 0,
            data: {
              monitorId: 7,
              window: { start: Number(searchParams.get('start')), end: Number(searchParams.get('end')) },
              collection: { state: 'empty', source: 'greptime_collection_events', event: null },
              alerts: {
                state: 'ready',
                source: 'current_alerts',
                scope: 'current',
                activeCount: 1,
                previews: [
                  {
                    id: 9,
                    status: 'firing',
                    severity: null,
                    summary: 'Connection failed on upstream ' + 'checkout-'.repeat(10),
                    activeAt: null
                  }
                ]
              },
              binding: { state: windows.length === 2 ? 'unavailable' : 'empty', identity: null }
            },
            msg: null
          }
        });
      });
      await page.goto('/monitors/7?metric=summary.responseTime&history=30m');
      const main = page.getByRole('main');
      const group = main.locator('[data-monitor-group=summary]');
      const other = main.locator('[data-monitor-group=network]');
      await expect(group).toContainText('27');
      await expect(other).toContainText('27');
      const search = main.getByRole('searchbox', { name: 'Search metrics' });
      await search.fill('summary');
      const missing = main.getByText('This monitor is not bound to an Entity.');
      const retry = main.getByRole('button', { name: 'Retry', exact: true });
      await expect(main.getByText('Could not load alerts and related signals')).toBeVisible();
      await expect(missing).toHaveCount(0);
      await retry.press('Enter');
      const alert = main.getByRole('region', { name: 'Current Alerts' });
      await expect(alert).toContainText('Connection failed');
      await expect(main.getByText('Some related signals could not be loaded.')).toBeVisible();
      await expect(missing).toHaveCount(0);
      await expect(search).toHaveValue('summary');
      await retry.press('Enter');
      await expect(missing).toBeVisible();
      await expect(retry).toHaveCount(0);
      await expect(search).toHaveValue('summary');
      await expect(group).toContainText('27');
      await expect(other).toHaveCount(0);
      const alertBox = await alert.boundingBox(),
        searchBox = await search.boundingBox();
      expect(alertBox!.y + alertBox!.height).toBeLessThanOrEqual(searchBox!.y);
      expect(windows).toHaveLength(3);
      expect(new Set(windows).size).toBe(1);
      expect(groups).toHaveLength(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
  );
}
