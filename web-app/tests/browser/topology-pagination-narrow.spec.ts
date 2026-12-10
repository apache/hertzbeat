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

// Engineering fixture only; every API response is synthetic in the supplied preview context.

test('keeps topology pagination labels intact at 390 pixels', async ({ page }) => {
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  await page.route(
    url => url.pathname === '/api/topology',
    route => route.fulfill({ json: { code: 0, data: edgePageFixture(), msg: null } })
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/topology');

  const controls = [
    page.getByRole('button', { name: 'Previous edge page' }),
    page.getByText('Edge page 1', { exact: true }),
    page.getByText('1501 matching edges', { exact: true }),
    page.getByRole('button', { name: 'Next edge page' }),
    page.getByRole('combobox', { name: 'Edges per page' })
  ];

  for (const control of controls) {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeLessThan(40);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }
});

function edgePageFixture() {
  const metrics = {
    requestRatePerSecond: null,
    requestCount: null,
    errorRate: null,
    errorCount: null,
    latencyP95Ms: null,
    latencyAvgMs: null
  };
  const nodes = Array.from({ length: 26 }, (_, index) => ({
    id: String(index),
    entityId: index + 1,
    entityName: index === 0 ? 'checkout' : `service-${index}`,
    entityType: 'service',
    namespace: 'commerce',
    environment: 'production',
    health: 'healthy',
    focus: index === 0,
    evidenceBadges: [],
    redMetrics: metrics
  }));
  const edges = Array.from({ length: 25 }, (_, index) => ({
    id: `edge-${index}`,
    relationId: index + 1,
    sourceNodeId: '0',
    targetNodeId: String(index + 1),
    sourceEntityId: 1,
    targetEntityId: index + 2,
    targetRef: null,
    sampleTraceId: null,
    sampleSpanId: null,
    firstSeen: null,
    lastSeen: null,
    relationType: 'calls',
    relationSource: 'entity-relation',
    status: 'observed',
    score: null,
    evidenceBadges: [],
    redMetrics: metrics
  }));
  return {
    apiBacked: true,
    focusEntityId: 1,
    depth: 1,
    partial: true,
    partialReasons: ['edge_page'],
    edgePage: { pageIndex: 0, pageSize: 25, totalElements: 1501, hasNext: true },
    sourceKinds: ['entity-relation'],
    nodes,
    edges,
    impactTimeline: []
  };
}
