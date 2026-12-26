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

const endpoint = {
  serviceName: 'orders',
  serviceNamespace: 'shop',
  environment: 'production',
  resource: 'POST /api/orders'
};
const latency = {
  requests: 5,
  errors: 1,
  latencySamples: 5,
  latencyP50Ms: 43,
  latencyP95Ms: 71,
  latencyP99Ms: 90,
  buckets: [{ upperMs: 100, count: 5 }]
};
function fixture() {
  const panel = {
    kind: 'Panel',
    spec: {
      display: { name: 'Checkout latency' },
      plugin: { kind: 'HertzBeatEndpointChart', spec: { version: 1, ...endpoint, view: { kind: 'latency' } } },
      queries: []
    }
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
  test(
    'reads endpoint evidence for the dashboard interval without replaying a sample at ' + width + 'px',
    async ({ page }) => {
      await prepareVisualPage(page, 'dashboards', 'en-US');
      await page.setViewportSize({ width, height: 901 });
      const row = fixture();
      const reads: unknown[] = [];
      await page.route('**/api/signal/dashboard', route => route.fulfill({ json: { code: 0, data: [row] } }));
      await page.route('**/api/entities/services/observations/operation-latency', route => {
        expect(route.request().method()).toBe('POST');
        reads.push(route.request().postDataJSON());
        return route.fulfill({ json: { code: 0, data: latency } });
      });
      const end = Date.parse('2026-12-07T10:30:00Z');
      for (const start of [end - 120_000, end - 60_000]) {
        const params = new URLSearchParams({
          dashboard: row.dashboardKey,
          start: String(start),
          end: String(end),
          timeZone: 'UTC'
        });
        await page.goto('/observability/dashboards?' + params.toString());
        await expect(page.getByText('71 ms', { exact: true })).toBeVisible();
        await settleVisualPage(page);
        const { resource, ...identity } = endpoint;
        expect(reads.at(-1)).toEqual({ ...identity, endpointResource: resource, start, end });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
      }
      expect(reads).toHaveLength(2);
    }
  );
}
