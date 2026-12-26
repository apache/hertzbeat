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
import dashboard from '../../src/platform/perses/model/fixtures/supported-dashboard.json' with { type: 'json' };
import { prepareVisualPage, settleVisualPage } from './visual-page';

import { serviceGraph } from './visual-service-map-fixture';

const scope = {
  version: 1,
  sourceKind: 'otlp-trace-call',
  environment: 'canary',
  nodeOrigin: 'reported',
  groupBy: 'team',
  depth: 1
};
function fixture() {
  const panel = {
    kind: 'Panel',
    spec: { display: { name: 'Checkout calls' }, plugin: { kind: 'HertzBeatServiceMap', spec: scope }, queries: [] }
  };
  const layouts = structuredClone(dashboard.spec.layouts);
  layouts[0].spec.items = [{ ...layouts[0].spec.items[0], width: 24, height: 12 }];
  const document = { ...dashboard, spec: { ...dashboard.spec, panels: { jvm: panel }, layouts, variables: [] } };
  return {
    version: 'hertzbeat-perses-v1',
    dashboardKey: dashboard.metadata.name,
    title: dashboard.spec.display.name,
    revision: 0,
    document
  };
}

for (const width of [1331, 390]) {
  test('renders a scoped map and opens its exact interval at ' + width + 'px', async ({ page }) => {
    await prepareVisualPage(page, 'dashboards', 'en-US');
    await page.setViewportSize({ width, height: 901 });
    const row = fixture();
    const reads: URL[] = [];
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/signal/dashboard', route => route.fulfill({ json: { code: 0, data: [row] } }));
    await page.route(
      url =>
        ['/api/entities/services/observations/map', '/api/entities/services/observations/map/profiles'].includes(
          url.pathname
        ),
      r => r.fulfill({ json: { code: 0, data: { services: [], partial: false } } })
    );
    await page.route('**/api/topology/relations?*', route => {
      const request = new URL(route.request().url());
      reads.push(request);
      return route.fulfill({
        json: {
          code: 0,
          data: { graph: { ...serviceGraph(), focusEntityId: null }, sampleTimes: {}, nextCursor: null }
        }
      });
    });
    const end = Date.parse('2026-12-07T10:30:00Z');
    for (const start of [end - 30 * 86_400_000, end - 120_000, end - 60_000]) {
      const params = new URLSearchParams({
        dashboard: row.dashboardKey,
        start: String(start),
        end: String(end),
        timeZone: 'UTC'
      });
      await page.goto('/observability/dashboards?' + params.toString());
      const panel = page.locator('[data-service-map-panel]');
      await expect(panel).toBeVisible();
      await expect(panel.locator('canvas').first()).toBeVisible();
      await settleVisualPage(page);
      const query = reads.at(-1)!.searchParams;
      expect(Object.fromEntries(query)).toMatchObject({
        environment: 'canary',
        start: String(start),
        end: String(end)
      });
      expect(query.has('nodeOrigin')).toBe(false);
      expect(query.has('groupBy')).toBe(false);
      const open = panel.getByRole('link', { name: 'Service map' });
      await expect(open).toBeVisible();
      const target = new URL((await open.getAttribute('href'))!, page.url());
      expect(target.pathname).toBe('/topology');
      expect(Object.fromEntries(target.searchParams)).toMatchObject({
        sourceKind: scope.sourceKind,
        start: String(start),
        end: String(end),
        environment: 'canary',
        timeZone: 'UTC',
        nodeOrigin: 'reported',
        groupBy: 'team'
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
    expect(reads).toHaveLength(3);
    const panel = page.locator('[data-service-map-panel]');
    const group = panel.getByRole('combobox');
    await group.focus();
    await group.press('ArrowDown');
    await group.press('Enter');
    await expect(panel.locator('strong')).toHaveText(/checkout|cart/);
    const link = panel.getByRole('link', { name: 'Service map' });
    const href = new URL((await link.getAttribute('href'))!, page.url());
    expect(href.searchParams.get('nodeId')).toMatch(/^(checkout|cart)$/);
    await link.click();
    await expect(page).toHaveURL(href.toString());
    await expect.poll(() => reads.length).toBeGreaterThan(3);
    const detail = reads.at(-1)!.searchParams;
    expect(detail.get('start')).toBe(String(end - 60_000));
    for (const key of ['nodeId', 'groupBy', 'nodeOrigin', 'search']) expect(detail.has(key)).toBe(false);
    if (width === 1331) {
      const add = page.getByRole('link', { name: 'Add to dashboard', exact: true });
      await expect(add).toBeVisible();
      await add.click();
      const back = page.getByRole('link', { name: 'Return to source query', exact: true });
      await expect(back).toBeVisible();
      const source = new URL((await back.getAttribute('href'))!, page.url());
      for (const [key, value] of href.searchParams) expect(source.searchParams.get(key)).toBe(value);
      await page.getByRole('button', { name: 'Create dashboard from selection', exact: true }).click();
      await expect(page.locator('[data-service-map-panel] canvas').first()).toBeVisible();
      await expect(page.locator('[data-service-map-panel]').getByRole('link')).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });
}
