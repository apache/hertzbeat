/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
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
import { serviceGraph } from './visual-service-map-fixture';
import { installBackendContract } from './production-browser-support';

const start = 1772500860000;
const end = start + 90_000;
const base = '/api/entities/services/observations/';
const versionRows = [
  { version: '2.0', requests: 12, errors: 1, latencyP95Ms: 210 },
  { version: '2.1', requests: 12, errors: 4, latencyP95Ms: 425 }
];

test.beforeEach(async ({ page }) => {
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  const responses = new Map<string, unknown>([
    ['/api/topology/relations', { graph: serviceGraph(), sampleTimes: {}, nextCursor: null }],
    [base + 'map', { services: [], partial: false }],
    [base + 'map/profiles', { services: [], partial: false }],
    [base + 'trend', []],
    [base + 'dependency-trends', []],
    [
      base + 'context',
      {
        settings: { revision: null, targetBasisPoints: null, windowDays: null, componentId: null },
        componentName: null,
        deployments: [],
        monitoring: null,
        failures: [],
        incidents: [],
        objectiveRequests: null,
        versions: [...versionRows].reverse().map(({ version }) => ({ version, firstSeen: start, lastSeen: end }))
      }
    ],
    [base + 'context/monitors', []],
    ['/api/status/page/public/component', []],
    [
      base + 'context/comparison',
      { totals: versionRows, traffic: [], endpoints: [], errorTypes: [], endpointTotal: 0, errorTypeTotal: 0 }
    ]
  ]);
  await page.route(
    url => responses.has(url.pathname),
    route =>
      route.fulfill({ json: { code: 0, data: responses.get(new URL(route.request().url()).pathname), msg: null } })
  );
  await page.setViewportSize({ width: 1331, height: 901 });
  await page.goto(
    '/topology?sourceKind=otlp-trace-call&depth=1&nodeId=checkout&timeZone=UTC&start=' + start + '&end=' + end
  );
  await expect(page.getByRole('button', { name: 'Service settings' })).toBeVisible();
});

test('keeps the baseline and comparison in separate readable columns', async ({ page }) => {
  await page.locator('summary').filter({ hasText: 'Observed versions' }).click();
  await page.getByRole('button', { name: 'Compare versions' }).click();
  const panel = page.getByRole('dialog', { name: /Compare versions/ });
  const rows = panel.getByRole('region', { name: 'Version totals' }).getByRole('row');
  await expect(rows.first().getByRole('columnheader')).toHaveText(['Measure', '2.0', '2.1']);
  await expect(rows.filter({ hasText: 'Error rate' }).getByRole('cell')).toHaveText(['8.33%', '33.33%']);
  for (const width of [1331, 820, 390]) {
    await page.setViewportSize({ width, height: 901 });
    await expect
      .poll(async () =>
        rows.first().evaluate(row => {
          const cells = Array.from(row.children).map(cell => cell.getBoundingClientRect());
          const rect = row.getBoundingClientRect();
          return (
            cells.length === 3 &&
            rect.right <= innerWidth + 1 &&
            cells.every(c => c.width >= rect.width * 0.25 && c.right <= rect.right + 1)
          );
        })
      )
      .toBe(true);
  }
});

test('keeps an unsaved service target when the inspector changes presentation', async ({ page }) => {
  await page.getByRole('button', { name: 'Service settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Service settings' });
  const target = dialog.getByRole('spinbutton', { name: 'Request success target' });
  await target.fill('99.25');
  await target.press('Tab');
  for (const width of [390, 1331]) {
    await page.setViewportSize({ width, height: 901 });
    const compact = page.getByRole('dialog', { name: 'Selection details' });
    if (width === 390) await expect(compact).toBeAttached();
    else await expect(compact).not.toBeAttached();
    await expect(target).toHaveValue('99.25');
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled();
  }
});

test('service calls keep their selected node and investigation window after visiting deployment evidence', async ({
  page
}) => {
  await page.route('**/api/entities/services/observations/directory?*', route => {
    const params = Object.fromEntries(new URL(route.request().url()).searchParams);
    expect(params).toMatchObject({
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'canary',
      start: String(start),
      end: String(end)
    });
    return route.fulfill({ status: 503, json: { code: 1, data: null } });
  });
  const visit = page.getByRole('link', { name: 'Open service details' });
  await expect(page.getByRole('main')).toHaveCount(1);
  await visit.press('Enter');
  await expect(page).toHaveURL(/observed=true/u);
  await page.getByRole('link', { name: 'Service map' }).press('Enter');
  await expect(visit).toBeVisible();
  const route = new URL(page.url());
  expect(route.pathname).toEqual('/topology');
  expect(Object.fromEntries(route.searchParams)).toMatchObject({
    sourceKind: 'otlp-trace-call',
    nodeId: 'checkout',
    start: String(start),
    end: String(end),
    timeZone: 'UTC'
  });
});

test('a temporary outage preserves the last graph but denied access removes the graph and service inspector', async ({
  page
}) => {
  const main = page.getByRole('main');
  const refresh = main.getByRole('button', { name: 'Refresh', exact: true });
  const selected = main.getByRole('link', { name: 'Open service details' });
  let status = 503;
  await page.route(
    url => url.pathname === '/api/topology/relations',
    route => route.fulfill({ status, json: { code: 1, data: null } })
  );
  await refresh.press('Enter');
  await expect(main.getByText('The refresh failed. The last confirmed topology remains visible.')).toBeVisible();
  await expect(selected).toBeVisible();
  status = 403;
  await refresh.press('Enter');
  await expect(main.getByText('You do not have permission to view topology evidence.')).toBeVisible();
  await expect(selected).toHaveCount(0);
  await expect(main.getByText('checkout', { exact: true })).toHaveCount(0);
});

test('a direct empty relations batch can return to the same deployment and fixed window', async ({ page }) => {
  const cursor = '00000000-0000-4000-8000-000000000001.d' + '0'.repeat(64);
  const url = new URL(page.url());
  url.searchParams.set('centerService', 'checkout');
  url.searchParams.set('centerNamespace', 'commerce');
  url.searchParams.set('after', cursor);
  const requests: URLSearchParams[] = [];
  await page.route(
    url => url.pathname === '/api/topology/relations',
    route => {
      const params = new URL(route.request().url()).searchParams;
      requests.push(params);
      if (!params.has('after')) return route.fallback();
      const graph = {
        ...serviceGraph(),
        nodes: [],
        edges: [],
        edgePage: { pageSize: 25, pageIndex: 0, totalElements: 0, hasNext: false }
      };
      return route.fulfill({ json: { code: 0, data: { graph, sampleTimes: {}, nextCursor: null } } });
    }
  );
  await page.goto(url.href);
  const main = page.getByRole('main');
  // The empty batch retires the selected node. The first keypress must also work during that correction.
  await main.getByRole('button', { name: 'First batch' }).press('Enter');
  await expect(main.getByRole('button', { name: 'Filter', exact: true })).toBeVisible();
  expect(requests[0]?.get('after')).toBe(cursor);
  expect(requests.at(-1)?.has('after')).toBe(false);
  const scope = { centerService: 'checkout', centerNamespace: 'commerce', start: String(start), end: String(end) };
  expect(Object.fromEntries(requests.at(-1)!)).toMatchObject(scope);
  const first = new URL(page.url());
  expect(first.searchParams.has('after')).toBe(false);
  expect(first.searchParams.has('nodeId')).toBe(false);
  expect(requests.filter(request => !request.has('after'))).toHaveLength(1);
  expect(Object.fromEntries(first.searchParams)).toMatchObject({
    ...scope,
    timeZone: 'UTC',
    sourceKind: 'otlp-trace-call'
  });
});

test('entering the selected service in a map filter keeps the deployment identity', async ({ page }) => {
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Filter', exact: true }).press('Enter');
  const service = main.getByRole('textbox', { name: 'Center service' });
  await service.fill('checkout');
  const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/topology/relations');
  await service.press('Enter');
  const params = new URL((await response).url()).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({ centerService: 'checkout', centerNamespace: 'commerce' });
  await expect(main.getByRole('link', { name: 'Open service details' })).toBeVisible();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    centerNodeId: 'checkout',
    nodeId: 'checkout'
  });
});
