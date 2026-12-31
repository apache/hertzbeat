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

import { expect, test, type Page } from '@playwright/test';
import { installBackendContract } from './production-browser-support';
import { serviceGraph } from './visual-service-map-fixture';

// Synthetic OTLP responses in a fresh browser context.
const start = 1772500860000;
const end = start + 90_000;

function relationBatch() {
  const graph = serviceGraph();
  const [peer, checkout] = graph.nodes;
  const [edge] = graph.edges;
  if (!peer || !checkout || !edge) throw new Error('Incomplete service map fixture');
  const root = { ...checkout, focus: false };
  const targets = Array.from({ length: 26 }, (_, index) => {
    const id = 'peer-' + String(index + 1).padStart(2, '0');
    return { ...peer, id, entityId: index + 2, entityName: id };
  });
  const edges = targets.map((target, index) => ({
    ...edge,
    id: 'call-' + (index + 1),
    relationId: null,
    targetNodeId: target.id,
    targetEntityId: target.entityId,
    status: 'confirmed',
    relationType: 'trace-call',
    evidenceBadges: ['otlp-trace-call']
  }));
  return {
    graph: {
      ...graph,
      nodes: [root, ...targets],
      edges,
      focusEntityId: null,
      edgePage: { pageIndex: 0, pageSize: 0, totalElements: edges.length, hasNext: false }
    },
    sampleTimes: {},
    nextCursor: null
  };
}

const isolated = {
  nodeId: 'unattached',
  identity: {
    entityId: null,
    serviceName: 'unattached',
    serviceNamespace: 'commerce',
    deploymentEnvironment: 'canary'
  },
  profile: { technology: 'java', team: null, application: null, healthSource: null, evaluatedAt: null },
  summary: null
};

async function installRelations(page: Page) {
  const reads: URLSearchParams[] = [];
  const replies = new Map<string, unknown>([
    ['/api/topology/relations', relationBatch()],
    ['/api/entities/services/observations/map', { services: [isolated], partial: false }],
    ['/api/entities/services/observations/map/profiles', { services: [], partial: false }]
  ]);
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  await page.route(
    url => replies.has(url.pathname),
    route => {
      const endpoint = new URL(route.request().url());
      if (endpoint.pathname === '/api/topology/relations') reads.push(endpoint.searchParams);
      return route.fulfill({ json: { code: 0, data: replies.get(endpoint.pathname), msg: null } });
    }
  );
  return reads;
}

async function summary(page: Page) {
  const main = page.getByRole('main');
  const field = (label: string) => main.getByText(label, { exact: true }).locator('..').locator('strong').innerText();
  return [Number(await field('Displayed nodes')), Number(await field('Displayed edges'))];
}

for (const width of [1331, 390]) {
  test('keeps the complete OTLP batch on the map while the evidence table pages at ' + width, async ({ page }) => {
    const reads = await installRelations(page);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 901 });
    await page.goto('/topology?sourceKind=otlp-trace-call&depth=1&timeZone=UTC&start=' + start + '&end=' + end);
    const main = page.getByRole('main');
    const table = main.locator('table').filter({ hasText: 'checkout' }).first();
    const next = main.getByRole('button', { name: 'Next edge page' });
    const prev = main.getByRole('button', { name: 'Previous edge page' });
    await expect(main.getByText('26 matching edges', { exact: true })).toBeVisible();
    await expect(next).toBeEnabled();
    await expect(table).toContainText('peer-01');
    await expect(table).not.toContainText('peer-26');
    const first = await summary(page);
    await next.press('Enter');
    await expect(prev).toBeEnabled();
    await expect(table).toContainText('peer-26');
    await expect(table).not.toContainText('peer-01');
    const second = await summary(page);
    await expect(next).toBeDisabled();
    await expect(page).toHaveURL(/[?&]pageIndex=1(?:&|$)/);
    await prev.press('Enter');
    await expect(next).toBeEnabled();
    await expect(table).toContainText('peer-01');
    const restored = await summary(page);
    expect([first, second, restored]).toEqual([
      [28, 26],
      [28, 26],
      [28, 26]
    ]);
    expect(reads).toHaveLength(1);
    const [batch] = reads;
    if (!batch) throw new Error('Missing relation batch');
    expect(Object.fromEntries(batch)).toMatchObject({ start: String(start), end: String(end) });
    for (const key of ['after', 'pageIndex', 'pageSize']) expect(batch.has(key)).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
