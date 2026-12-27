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

import type { Page } from '@playwright/test';

export function serviceGraph() {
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

export async function installMap(page: Page, graph: ReturnType<typeof serviceGraph>, services: unknown[] = []) {
  const responses = new Map<string, unknown>([
    ['/api/topology', graph],
    ['/api/topology/relations', { graph, sampleTimes: {}, nextCursor: null }],
    ['/api/entities/services/observations/map', { services, partial: false }],
    ['/api/entities/services/observations/map/profiles', { services, partial: false }]
  ]);
  await page.route(
    url => responses.has(url.pathname),
    route =>
      route.fulfill({ json: { code: 0, data: responses.get(new URL(route.request().url()).pathname), msg: null } })
  );
}
