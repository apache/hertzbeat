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

function serviceGraph() {
  const redMetrics = {
    requestRatePerSecond: null,
    requestCount: null,
    errorRate: null,
    errorCount: null,
    latencyP95Ms: null,
    latencyAvgMs: null
  };
  return {
    apiBacked: true,
    focusEntityId: 1,
    depth: 1,
    partial: false,
    partialReasons: [],
    edgePage: { pageIndex: 0, pageSize: 25, totalElements: 1, hasNext: false },
    sourceKinds: ['otlp-trace-call'],
    edges: [
      {
        id: 'edge-1',
        relationId: 1,
        sourceNodeId: 'checkout',
        targetNodeId: 'cart',
        sourceEntityId: 1,
        targetEntityId: 2,
        targetRef: null,
        sampleTraceId: null,
        sampleSpanId: null,
        firstSeen: null,
        lastSeen: null,
        relationType: 'calls',
        relationSource: 'otlp-trace-call',
        status: 'observed',
        score: null,
        evidenceBadges: [],
        redMetrics
      }
    ],
    impactTimeline: [],
    nodes: [
      {
        id: 'cart',
        entityId: 2,
        entityName: 'cart',
        entityType: 'service',
        namespace: 'commerce',
        environment: 'canary',
        health: 'healthy',
        focus: false,
        evidenceBadges: [],
        redMetrics
      },
      {
        id: 'checkout',
        entityId: 1,
        entityName: 'checkout',
        entityType: 'service',
        namespace: 'commerce',
        environment: 'canary',
        health: 'healthy',
        focus: true,
        evidenceBadges: [],
        redMetrics
      }
    ]
  };
}
