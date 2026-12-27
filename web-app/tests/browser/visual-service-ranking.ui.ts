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

import { expect, test, type Page, type Locator } from '@playwright/test';
import { prepareVisualPage } from './visual-page';
import { installMap, serviceGraph } from './visual-service-map-fixture';

const window = { start: 1796637600000, end: 1796639400000 };
const directory = '/observability/services?start=' + window.start + '&end=' + window.end + '&timeZone=UTC';
const serviceName = 'checkout';
function record(id: number) {
  return {
    entity: { id, name: 'catalog-' + id, type: 'service', displayName: serviceName, environment: 'catalog-default' },
    identityCount: 1,
    monitorCount: 0,
    relationCount: 0,
    activeAlertCount: 0
  };
}
function row(id: number) {
  const identity = {
    workspaceId: 'default',
    entityId: String(id),
    entityType: 'service',
    serviceName,
    serviceNamespace: 'shop-' + id,
    deploymentEnvironment: id === 11 ? null : 'stage'
  };
  const summary = {
    requestCount: 100 + id,
    errorCount: 0,
    errorRate: 0,
    requestRatePerSecond: 1,
    latencyAverageMs: null,
    latencyP95Ms: null
  };
  return { entity: record(id), identity, summary, state: 'ready' };
}

async function directoryFixture(page: Page) {
  await prepareVisualPage(page, 'entities', 'en-US');
  const reads: string[] = [];
  await page.route('**/api/entities/services/red?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const sort = params.get('sort'),
      order = params.get('order'),
      pageIndex = Number(params.get('pageIndex'));
    reads.push([sort, order, pageIndex].join(':'));
    const rows = Array.from({ length: 11 }, (_, i) => row(i + 1));
    if (sort === 'requestCount' && order === 'desc') rows.reverse();
    const data = {
      state: 'ready',
      candidateLimit: 500,
      totalElements: rows.length,
      pageIndex,
      pageSize: 10,
      sort,
      order,
      window,
      source: 'greptime_flow',
      population: 'observed_server_spans',
      resolutionSeconds: 60,
      content: rows.slice(pageIndex * 10, (pageIndex + 1) * 10)
    };
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.route('**/api/entities?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const data = { pageIndex: 0, pageSize: Number(params.get('pageSize')), totalElements: 1, content: [record(7)] };
    return route.fulfill({ json: { code: 0, data } });
  });
  return reads;
}

function heading(page: Page, name: string) {
  return page.getByRole('main').getByRole('columnheader', { name, exact: true });
}
const width = (element: Locator) => element.evaluate(el => el.getBoundingClientRect().width);

for (const view of ['performance', 'registered']) {
  test(
    'keeps the service width while resizing, cancelling, moving and resetting ' + view + ' fields',
    async ({ page }) => {
      const reads = await directoryFixture(page);
      await page.setViewportSize({ width: 1680, height: 950 });
      await page.goto(directory + '&view=' + view);
      const identity = heading(page, 'Service');
      const name = view === 'performance' ? 'Observed requests' : 'Environment';
      const field = heading(page, name);
      const edge = field.getByRole('separator');
      const grip = field.getByRole('button', { name, exact: true });
      await expect(field).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const pinned = await width(identity);
      const original = await width(field);
      const checkWidth = async (delta: number) => {
        await expect.poll(async () => Math.abs((await width(identity)) - pinned)).toBeLessThanOrEqual(1);
        await expect.poll(async () => Math.abs((await width(field)) - original - delta)).toBeLessThanOrEqual(1);
      };
      await edge.press('ArrowLeft');
      await checkWidth(-16);
      await edge.press('ArrowRight');
      await edge.press('ArrowRight');
      await checkWidth(16);
      const box = await edge.boundingBox();
      if (!box) throw new Error('Missing column resize control');
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 50, y, { steps: 5 });
      await expect(edge).toHaveAttribute('aria-valuenow', String(Math.round(original + 66)));
      await checkWidth(66);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await checkWidth(16);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 32, y, { steps: 4 });
      await page.mouse.up();
      await checkWidth(48);
      await edge.press('Home');
      await expect(edge).toHaveAttribute('aria-valuenow', '64');
      await checkWidth(64 - original);
      await edge.press('End');
      await expect(edge).toHaveAttribute('aria-valuenow', '560');
      await checkWidth(560 - original);
      await grip.click();
      await page.getByRole('menuitem', { name: 'Reset columns' }).click();
      await checkWidth(0);
      await expect(grip).toBeFocused();
      const left = await field.evaluate(el => el.getBoundingClientRect().left);
      const position = () => field.evaluate(el => el.getBoundingClientRect().left);
      await grip.click();
      await page.getByRole('menuitem', { name: 'Move ' + name + ' right' }).click();
      await expect(grip).toBeFocused();
      await expect.poll(position).toBeGreaterThan(left);
      await grip.click();
      await page.getByRole('menuitem', { name: 'Reset columns' }).click();
      await checkWidth(0);
      await expect(grip).toBeFocused();
      await expect.poll(position).toBeCloseTo(left, 0);
      const target = heading(page, view === 'performance' ? 'Error requests' : 'Catalog source');
      const targetWidth = await width(target);
      await grip.dragTo(target, { targetPosition: { x: targetWidth - 12, y: 12 } });
      await expect.poll(position).toBeGreaterThan(left);
      await grip.press('ArrowLeft');
      await expect(grip).toBeFocused();
      await expect.poll(position).toBeCloseTo(left, 0);
      expect(reads).toEqual(view === 'performance' ? ['errorCount:desc:0'] : []);
    }
  );
}

for (const width of [1331, 390]) {
  test('sorts service deployments on the server and resets the page at ' + width + 'px', async ({ page }) => {
    const reads = await directoryFixture(page);
    await page.setViewportSize({ width, height: 901 });
    await page.goto(directory + '&pageIndex=1');
    const main = page.getByRole('main');
    await expect(main.getByText('shop-11', { exact: true })).toBeVisible();
    await expect(main.getByText('catalog-default', { exact: true })).toHaveCount(0);
    await expect(main.getByText('All environments', { exact: true })).toBeVisible();
    await expect(heading(page, 'Error requests')).toHaveAttribute('aria-sort', 'descending');
    if (width === 390) await main.getByRole('button', { name: 'All columns' }).click();
    const requests = heading(page, 'Observed requests');
    await requests.click();
    await expect(requests).toHaveAttribute('aria-sort', 'descending');
    await expect(main.getByRole('row').nth(1)).toContainText('shop-11');
    expect(new URL(page.url()).searchParams.has('pageIndex')).toBe(false);
    await requests.press('Enter');
    await expect(requests).toHaveAttribute('aria-sort', 'ascending');
    await expect(main.getByRole('row').nth(1)).toContainText('shop-1');
    await main.getByTitle('2', { exact: true }).click();
    await expect(main.getByText('shop-11', { exact: true })).toBeVisible();
    expect(reads).toEqual(['errorCount:desc:1', 'requestCount:desc:0', 'requestCount:asc:0', 'requestCount:asc:1']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

for (const width of [1331, 390]) {
  test('returns from a fixed service map to its ranking at ' + width, async ({ page }) => {
    const reads = await directoryFixture(page);
    await installMap(page, serviceGraph());
    await page.setViewportSize({ width, height: 901 });
    await page.goto(directory + '&search=checkout&environmentFilter=canary&sort=errorCount&order=desc&pageIndex=1');
    const main = page.getByRole('main');
    const map = main.getByRole('link', { name: 'Service map', exact: true });
    const list = main.getByRole('link', { name: 'Service directory', exact: true });
    const range = main.getByRole('button', { name: /Investigation time range/ });
    const scope = () => Object.fromEntries(new URL(page.url()).searchParams);
    await expect.poll(() => reads.at(-1)).toBe('errorCount:desc:1');
    await map.press('Enter');
    await expect(range).toBeVisible();
    await expect(page.getByTestId('shell-time-policy')).toHaveCount(0);
    expect(scope()).toMatchObject({
      environment: 'canary',
      search: 'checkout',
      start: String(window.start),
      end: String(window.end),
      timeZone: 'UTC'
    });
    expect(scope().pageIndex).toBeUndefined();
    const row = main.locator('#topology-evidence-table').getByRole('row').filter({ hasText: 'checkout' });
    await row.press('Enter');
    await expect.poll(() => scope().nodeId).toBe('checkout');
    if (width < 620) {
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await list.click();
    await expect(map).toBeVisible();
    expect(scope()).toMatchObject({
      pageIndex: '1',
      environmentFilter: 'canary',
      sort: 'errorCount',
      order: 'desc',
      search: 'checkout'
    });
    const search = main.getByRole('search', { name: 'Find services' });
    const name = search.getByRole('textbox', { name: 'Find services' });
    const environment = search.getByRole('textbox', { name: 'Filter catalog environment' });
    const before = scope();
    await expect(main.getByRole('time')).toHaveAttribute('title', /2026.*UTC/);
    await name.fill(' checkout ');
    await environment.fill('  canary  ');
    await environment.press('Enter');
    await expect(name).toHaveValue('checkout');
    await expect(environment).toHaveValue('canary');
    expect(scope()).toEqual(before);
    await map.click();
    await expect(range).toBeVisible();
    if (width > 620) await expect.poll(() => scope().nodeId).toBe('checkout');
    await range.click();
    await page.getByRole('menuitem', { name: 'Range 15m', exact: true }).click();
    await expect.poll(() => Number(scope().end) - Number(scope().start)).toBe(900000);
    const changed = scope();
    await expect(list).toHaveAttribute('href', new RegExp(`[?&]start=${changed.start}(&|$)`, 'u'));
    await expect(row).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await list.click();
    await expect(map).toBeVisible();
    expect(scope()).toMatchObject({
      environmentFilter: 'canary',
      sort: 'errorCount',
      order: 'desc',
      search: 'checkout',
      start: changed.start,
      end: changed.end,
      timeZone: 'UTC'
    });
    expect(scope().pageIndex).toBeUndefined();
    await expect.poll(() => reads.at(-1)).toBe('errorCount:desc:0');
  });
}

for (const [view, width] of [
  ['performance', 1331],
  ['performance', 390],
  ['registered', 1331],
  ['registered', 390]
] as const) {
  test('returns focus from the selected service to its ' + view + ' row at ' + width, async ({ page }) => {
    await directoryFixture(page);
    await page.setViewportSize({ width, height: 901 });
    await page.goto(directory + '&view=' + view);
    const main = page.getByRole('main');
    const row = main.locator('tr[data-row-key="7"]').getByRole('button', { name: 'checkout', exact: true });
    await row.press('Enter');
    const back = main.getByRole('button', { name: 'Back to service directory' });
    await expect(back).toBeFocused();
    await expect(main.getByRole('button', { name: 'Open metrics' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(row).toBeFocused();
    if (view === 'performance' && width === 390)
      await main.getByRole('button', { name: 'All columns', exact: true }).click();
    await row.press('Enter');
    await expect(back).toBeFocused();
    if (view === 'registered') {
      await main.getByRole('button', { name: 'Open metrics' }).press('Enter');
      await expect(page.locator('#explore-panel-metrics')).toBeVisible();
      expect(new URL(page.url()).searchParams.get('entityId')).toBe('7');
      await page.goBack();
      await expect(back).toBeVisible();
    }
    await back.press('Enter');
    await expect(row).toBeFocused();
    if (view === 'performance' && width === 390)
      await expect(main.getByRole('button', { name: 'Compact columns', exact: true })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('view')).toBe(view);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

test('pins the registered service during horizontal scroll only above the narrow breakpoint', async ({ page }) => {
  await directoryFixture(page);
  await page.setViewportSize({ width: 640, height: 901 });
  await page.goto(directory + '&view=registered');
  const service = page.locator('[data-service-id="7"]');
  const identity = heading(page, 'Service');
  const field = heading(page, 'Environment');
  const scroller = page.locator('.ant-table-content').filter({ has: service });
  await expect(service).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const positions = (offset: number) =>
    scroller.evaluate(async (element, left) => {
      element.scrollLeft = left;
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return { offset: element.scrollLeft, origin: element.getBoundingClientRect().left };
    }, offset);
  const left = (item: Locator, origin: number) => item.evaluate((el, x) => el.getBoundingClientRect().left - x, origin);
  for (const size of [640, 390, 640]) {
    await page.setViewportSize({ width: size, height: 901 });
    const edge = field.getByRole('separator');
    const initial = await width(field);
    await edge.press('ArrowRight');
    await expect.poll(() => width(field)).toBeCloseTo(initial + 16, 0);
    await edge.press('ArrowLeft');
    await expect.poll(() => width(field)).toBeCloseTo(initial, 0);
    const start = await positions(0);
    const columns = [identity, service, field];
    const before = await Promise.all(columns.map(item => left(item, start.origin)));
    const end = await positions(80);
    expect(end.offset).toBeGreaterThan(30);
    for (const [index, column] of columns.entries()) {
      const move = size === 390 || column === field ? end.offset : 0;
      expect(Math.abs(before[index] - (await left(column, end.origin)) - move)).toBeLessThanOrEqual(1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
});
