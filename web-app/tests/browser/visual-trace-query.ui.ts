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

import { expect, test, type Page } from '@playwright/test';
import { prepareVisualPage } from './visual-page';
import { traceListRows } from './production-workbench-layout-fixtures';

const traceId = '0123456789abcdef0123456789abcdef';
const operation = 'checkout/ingress';
type RequestBody = {
  contract: string;
  requestId: string;
  shape: string;
  window: { start: number; end: number; endExclusive: boolean };
  population: string;
  scope: { traceId?: string; operationName?: string };
  operationSet?: { match: string; values: string[] };
  options: { field?: string; pageIndex?: number; pageSize?: number; sort?: string };
};

function responseFor({ contract, requestId, shape, window, population, scope, operationSet, options }: RequestBody) {
  const receipt = { contract, requestId, shape };
  if (shape !== 'list' && shape !== 'facets') {
    return {
      ...receipt,
      applied: null,
      evidence: { state: 'unavailable', window, population, coverage: null, data: null }
    };
  }
  const effectiveScope = {
    workspaceId: 'default',
    entityId: null,
    entityType: null,
    instance: null,
    collectorId: null,
    endpoint: null,
    entityResolved: false,
    identityValues: {},
    serviceName: null,
    serviceNamespace: null,
    environment: null,
    traceId: scope.traceId ?? null,
    errorOnly: false,
    resourceIncludes: {},
    resourceExcludes: {},
    attributeIncludes: {},
    attributeExcludes: {},
    operationName: scope.operationName ?? null,
    minDurationNanos: null,
    maxDurationNanos: null,
    spanScope: null,
    hideInternal: false
  };
  const coverage = { mode: 'bounded', rowLimit: scope.traceId ? 5000 : 1500, scannedRows: 20, truncated: false };
  const operationIdentity = {
    field: 'span.operationName',
    source: 'physical.span_name',
    normalization: 'identity',
    caseSensitive: true
  };
  const applied = {
    operationIdentity,
    operationSet: operationSet
      ? { ...operationIdentity, ...operationSet, missingMatches: operationSet.match === 'exclude' }
      : null,
    stage: 'same-span-before-population',
    options,
    effectiveScope,
    window,
    population,
    coverage
  };
  const value = options.field === 'operationName' ? operation : 'checkout';
  const data =
    shape === 'list'
      ? {
          content: traceListRows(),
          totalElements: 1,
          pageIndex: options.pageIndex,
          pageSize: options.pageSize,
          sort: options.sort
        }
      : {
          field: options.field,
          totalCount: 1,
          missingCount: 0,
          membership: 'multiple',
          truncated: false,
          values: [{ value, count: 1, errorCount: 1 }]
        };
  return { ...receipt, applied, evidence: { state: 'ready', window, population, coverage, data } };
}

async function open(page: Page, time: string) {
  const missing = await prepareVisualPage(page, 'explore-traces', 'zh-CN');
  const lists: RequestBody[] = [];
  await page.route('**/api/traces/query-v2*', async route => {
    const request = route.request().postDataJSON() as RequestBody;
    if (request.shape === 'list') lists.push(request);
    await route.fulfill({ json: responseFor(request) });
  });
  await page.goto('/explore?signal=traces&timeRange=last-30m' + time);
  const row = page.locator('[data-trace-results]').getByText(operation, { exact: true }).first();
  await expect(row).toBeVisible();
  return { missing, lists, row };
}

async function checkDashboardAction(page: Page, enabled: boolean) {
  const trigger = page.getByRole('button', { name: /我的视图/u }).first();
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '查询操作' });
  const add = dialog.getByRole('button', { name: '添加到仪表盘' });
  await expect(add).toBeVisible();
  await expect(add).toBeEnabled({ enabled });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
}
test.use({ locale: 'zh-CN', viewport: { width: 1331, height: 901 } });
for (const width of [1331, 390]) {
  test('keeps pending exclusions editable after hiding the trace rail at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const { missing, lists } = await open(page, '');
    const rail = page.locator('[data-trace-filter-rail]');
    await rail.getByText('更多筛选', { exact: true }).click();
    const resource = rail.getByRole('textbox', { name: '资源属性 key=value', exact: true });
    const base = 'cloud.region=west';
    await resource.fill(base + ' AND service.name NOT IN ("api", "db")');
    await page.getByRole('button', { name: '隐藏筛选', exact: true }).click();
    const pending = page.getByRole('group', { name: '待查询条件' });
    const remove = pending.getByRole('button', { name: /排除.*api, db/ });
    await expect(remove).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await remove.press('Enter');
    await expect(remove).toHaveCount(0);
    await expect(page.locator('[data-trace-command] input.ant-input')).toBeFocused();
    await expect(pending).toBeVisible();
    await page.getByRole('button', { name: '显示筛选', exact: true }).click();
    await expect(resource).toHaveValue('cloud.region = west');
    expect(lists).toHaveLength(0);
    expect([...missing]).toEqual([]);
  });
  test('keeps long pending names bounded and independent from the HTTP status at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const { lists } = await open(page, '');
    const rail = page.locator('[data-trace-filter-rail]');
    const longName = '跨地域订单服务'.repeat(10) + '-billing-worker-europe-west';
    const service = rail.getByRole('textbox', { name: '服务名称', exact: true });
    await service.fill(longName);
    const code = rail.getByRole('combobox', { name: 'HTTP 状态码' });
    await code.click();
    await page.getByText('5xx', { exact: true }).filter({ visible: true }).first().click();
    await page.getByRole('button', { name: '隐藏筛选', exact: true }).click();
    const pending = page.getByRole('group', { name: '待查询条件' });
    await expect(pending.getByTitle('服务名称 · ' + longName)).toBeVisible();
    expect(await pending.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await pending.getByRole('button', { name: /5xx/ }).press('Enter');
    await expect(pending.getByRole('button', { name: /5xx/ })).toHaveCount(0);
    await pending.getByRole('button', { name: /跨地域订单服务/ }).press('Enter');
    await expect(pending).toHaveCount(0);
    await page.getByRole('button', { name: '显示筛选', exact: true }).click();
    await expect(service).toHaveValue('');
    expect(lists).toHaveLength(0);
  });
  test('reveals hidden invalid trace filters and restores editing at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const { missing, lists } = await open(page, '');
    const rail = page.locator('[data-trace-filter-rail]');
    await rail.getByText('更多筛选', { exact: true }).click();
    const id = rail.getByRole('textbox', { name: 'Trace ID', exact: true });
    await id.fill('invalid');
    await page.getByRole('button', { name: '隐藏筛选', exact: true }).click();
    await expect(rail).toBeHidden();
    await page.getByRole('button', { name: '查询', exact: true }).first().press('Enter');
    await expect(id).toHaveAttribute('aria-invalid', 'true');
    await expect(id).toBeFocused();
    await id.fill(traceId);
    await expect(id).toBeFocused();
    await expect(id).toHaveAttribute('aria-invalid', 'false');
    expect(lists).toHaveLength(0);
    expect([...missing]).toEqual([]);
  });
}

for (const time of [
  '',
  '&start=1796637600000&end=1796639400000',
  '&start=1796637600000&end=1796639400000&timeZone=UTC'
]) {
  test('a manually entered trace ID remains a removable list filter ' + (time || 'relative'), async ({ page }) => {
    const { missing, lists, row } = await open(page, time);
    await page.getByText('更多筛选', { exact: true }).first().click();
    const input = page.getByRole('textbox', { name: 'Trace ID', exact: true }).first();
    await input.fill(traceId);
    expect(lists).toHaveLength(0);
    await page.getByRole('button', { name: '查询', exact: true }).first().click();
    await page.waitForURL(url => url.searchParams.get('traceSearchId') === traceId && !url.searchParams.has('traceId'));
    await expect.poll(() => lists.at(-1)?.scope.traceId).toBe(traceId);
    if (!time) await checkDashboardAction(page, false);
    const remove = page.getByRole('button', { name: /Trace ID.*012345/u }).first();
    await expect(remove).toBeVisible();
    await expect(row).toBeVisible();
    await expect(page.locator('[data-hertzbeat-gantt]')).toHaveCount(0);
    await row.click();
    const gantt = page.locator('[data-hertzbeat-gantt]');
    await expect(gantt).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(gantt).toHaveCount(0);
    await expect(remove).toBeVisible();
    await remove.press('Enter');
    await page.waitForURL(url => !url.searchParams.has('traceSearchId') && !url.searchParams.has('traceId'));
    await expect.poll(() => lists.at(-1)?.scope.traceId).toBeUndefined();
    if (!time) await checkDashboardAction(page, true);
    await expect(row).toBeVisible();
    expect([...missing]).toEqual([]);
  });
}
test('operation predicate is submitted independently of raw text and can be cleared', async ({ page }) => {
  const { missing, lists, row } = await open(page, '&query=checkout');
  const submit = page.getByRole('button', { name: '查询', exact: true }).first();
  await submit.click();
  await expect.poll(() => lists.at(-1)?.scope.operationName).toBe('checkout');
  const rail = page.locator('[data-trace-filter-rail]');
  await rail.getByRole('button', { name: '操作', exact: true }).click();
  await rail.getByRole('button', { name: /切换值.*checkout\/ingress/u }).click();
  expect(lists.at(-1)?.operationSet).toBeUndefined();
  await submit.click();
  await expect.poll(() => lists.at(-1)?.operationSet).toEqual({ match: 'include', values: [operation] });
  await expect(row).toBeVisible();
  await checkDashboardAction(page, false);
  const remove = page.getByRole('button', { name: /操作.*包含.*checkout\/ingress/u }).first();
  await remove.press('Enter');
  await expect.poll(() => lists.at(-1)?.operationSet).toBeUndefined();
  expect(lists.at(-1)?.scope.operationName).toBe('checkout');
  await checkDashboardAction(page, true);
  await expect(remove).toHaveCount(0);
  await expect(row).toBeVisible();
  expect([...missing]).toEqual([]);
});

test('diagnoses invalid operation URLs and waits for a verified list before requesting analytics', async ({ page }) => {
  const missing = await prepareVisualPage(page, 'explore-traces', 'zh-CN');
  const requests: string[] = [];
  let rejected = true;
  await page.route('**/api/traces/query-v2*', async route => {
    const request = route.request().postDataJSON() as RequestBody;
    requests.push(request.shape);
    if (rejected || request.shape === 'facets') return route.fulfill({ status: 404, json: {} });
    await route.fulfill({ json: responseFor(request) });
  });
  const base = '/explore?signal=traces&timeRange=last-30m&start=1796637600000&end=1796639400000&traceOperation=';
  await page.goto(base + 'invalid');
  await expect(page.getByText('操作名筛选无效，请清除后重新选择。')).toBeVisible();
  expect(requests).toEqual([]);
  await page.getByRole('alert').getByRole('button', { name: '清空操作条件组' }).press('Enter');
  await page.waitForURL(url => !url.searchParams.has('traceOperation'));
  expect(new URL(page.url()).searchParams.get('start')).toBe('1796637600000');
  expect(new URL(page.url()).searchParams.get('end')).toBe('1796639400000');
  const operationState = {
    contract: 'trace-operation-set/v1',
    operationSet: { match: 'include', values: [operation] }
  };
  await page.goto(base + encodeURIComponent(JSON.stringify(operationState)));
  const unavailable = '服务端未能确认操作名筛选条件，请重试。';
  await expect(page.getByText(unavailable)).toBeVisible();
  expect(requests).toEqual(['list']);
  await expect(page.locator('[data-trace-results]').getByText(operation, { exact: true })).toHaveCount(0);
  rejected = false;
  await page.getByRole('button', { name: '重试', exact: true }).first().press('Enter');
  await expect.poll(() => requests.includes('facets')).toBe(true);
  const rail = page.locator('[data-trace-filter-rail]');
  await expect(rail.getByText(unavailable)).toBeVisible();
  await expect(page.locator('[data-trace-results]').getByText(operation, { exact: true }).first()).toBeVisible();
  expect([...missing]).toEqual([]);
});
