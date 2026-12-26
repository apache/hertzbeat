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
import dashboard from '../../src/platform/perses/model/fixtures/supported-dashboard.json' with { type: 'json' };
import { prepareVisualPage, settleVisualPage } from './visual-page';
import { resize } from './visual-interactions';

const end = Date.parse('2026-12-07T10:30:00Z');
const start = end - 120000;
const targets = ['First website', 'Second website', 'Pinned website'].map((name, index) => ({
  name,
  id: index + 7,
  app: 'website',
  instance: null
}));

function nativePanel(follow: boolean) {
  const panel = structuredClone(dashboard.spec.panels.jvm);
  panel.spec.display.name = follow ? 'Following response time' : 'Fixed response time';
  const common = { app: 'website', group: 'summary' };
  const monitor = follow ? { mode: 'follow', ...common } : { mode: 'fixed', ids: [9], ...common };
  Object.assign(panel.spec.queries[0].spec.plugin.spec, {
    query: { signal: 'metrics', queryKind: 'time-series', metric: { name: 'responseTime', monitor } }
  });
  return panel;
}

async function nativeBoard(page: Page) {
  await prepareVisualPage(page, 'dashboards', 'en-US');
  const document = structuredClone(dashboard);
  const items = document.spec.layouts[0].spec.items.slice(0, 2);
  items[1].content.$ref = '#/spec/panels/pinned';
  const spec = {
    ...document.spec,
    variables: [],
    monitorSelector: { app: 'website', defaultId: 7 },
    panels: { jvm: nativePanel(true), pinned: nativePanel(false) },
    layouts: [{ kind: 'Grid', spec: { items } }]
  };
  const dashboardKey = document.metadata.name;
  const row = {
    version: 'hertzbeat-perses-v1',
    title: spec.display.name,
    dashboardKey,
    document: { ...document, spec },
    revision: 0
  };
  const calls: number[] = [],
    writes: string[] = [];
  await page.route('**/api/signal/dashboard', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().method());
    return route.fulfill({ json: { code: 0, data: [row] } });
  });
  await page.route('**/api/signal/dashboard-monitors**', route => {
    const { pathname, searchParams } = new URL(route.request().url());
    const id = Number(pathname.split('/')[4]);
    const monitor = targets.find(item => item.id === id);
    if (pathname.endsWith('/samples')) {
      calls.push(id);
      expect(searchParams.get('field')).toBe('responseTime');
      expect(searchParams.get('group')).toBe('summary');
      const points = [0, 30100, 59830, 90200].map(delta => ({
        timestamp: start + delta,
        value: id + delta / 1000,
        dimension: null
      }));
      return route.fulfill({
        json: { code: 0, data: { monitor, unit: 'ms', intervalSeconds: 30, result: { points, truncated: false } } }
      });
    }
    if (pathname.endsWith('/catalog')) {
      const fields = [{ key: 'responseTime', names: { 'en-US': 'Response time' }, unit: 'ms' }];
      return route.fulfill({ json: { code: 0, data: [{ key: 'summary', names: {}, fields, dimensions: [] }] } });
    }
    const data = monitor ?? targets.filter(target => target.name.includes(searchParams.get('search') ?? ''));
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.goto(
    '/observability/dashboards?' +
      new URLSearchParams({
        dashboard: dashboardKey,
        start: String(start),
        end: String(end),
        timeZone: 'UTC'
      }).toString()
  );
  const main = page.getByRole('main');
  await expect(main.getByRole('img', { name: /response time/u })).toHaveCount(2);
  await settleVisualPage(page);
  return { main, calls, writes };
}

test('dashboard monitor keyboard selection reloads only following panels and leaves the saved default unchanged', async ({
  page
}) => {
  const { main, calls, writes } = await nativeBoard(page);
  expect([...calls].sort()).toEqual([7, 9]);
  const combo = main.getByRole('combobox', { name: 'Dashboard monitor', exact: true });
  await combo.press('Enter');
  await expect(page.getByText('Second website · website (#8)', { exact: true }).last()).toBeVisible();
  await combo.press('ArrowDown');
  await combo.press('Enter');
  await expect.poll(() => calls.at(-1)).toBe(8);
  await settleVisualPage(page);
  expect(calls).toHaveLength(3);
  await expect(main.getByRole('link', { name: 'Open Explore' })).toHaveCount(0);
  calls.length = 0;
  await page.reload();
  await expect(main.getByRole('img', { name: /response time/u })).toHaveCount(2);
  expect([...calls].sort()).toEqual([7, 9]);
  expect(writes).toEqual([]);
});

test('native editor hides telemetry context, restores the local source draft and fits narrow screens', async ({
  page
}) => {
  const { main, writes } = await nativeBoard(page);
  await resize(page, 390);
  await main.getByRole('button', { name: 'Edit dashboard', exact: true }).press('Enter');
  const source = main.getByRole('combobox', { name: 'Metric source' });
  await expect(source).toBeEnabled();
  await expect(main.getByRole('combobox', { name: 'Monitor binding' })).toBeVisible();
  await expect(main.getByText('Operation name', { exact: true })).toHaveCount(0);
  await source.press('Enter');
  await page.getByText('Telemetry (OTLP)', { exact: true }).last().click();
  await expect(main.getByRole('combobox', { name: 'Monitor binding' })).toHaveCount(0);
  await source.press('Enter');
  await page.getByText('Monitor field', { exact: true }).last().click();
  await expect(main.getByText('Response time (ms)', { exact: true }).first()).toBeVisible();
  await expect(main.getByRole('combobox', { name: 'Monitor binding' })).toBeEnabled();
  await settleVisualPage(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  expect(writes).toEqual([]);
});
