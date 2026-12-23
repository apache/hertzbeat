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

import { it, expect } from 'vitest';
import { projectServiceMap, visibleServiceCalls } from './service-map-projection';
import { combinedTopologyPages, nextMapPage } from './service-relation-pages';
import { parseTopologyQuery, writeTopologyQuery, changeTopologyScope, serviceCallSource } from './topology-model';
import type { TopologyNode, TopologyEdge, TopologyGraph } from './topology-contract';

const redMetrics = {
  requestRatePerSecond: null,
  requestCount: null,
  errorRate: null,
  errorCount: null,
  latencyP95Ms: null,
  latencyAvgMs: null
};
function node(id: string, entityName = id): TopologyNode {
  return {
    id,
    entityId: null,
    entityName,
    entityType: 'service',
    namespace: '',
    environment: 'prod',
    health: 'unknown',
    focus: false,
    evidenceBadges: [],
    redMetrics
  };
}
function edge(from: string, to: string): TopologyEdge {
  return {
    id: from + '-' + to,
    sourceNodeId: from,
    targetNodeId: to,
    sourceEntityId: null,
    targetEntityId: null,
    relationId: null,
    targetRef: null,
    sampleTraceId: null,
    sampleSpanId: null,
    firstSeen: null,
    lastSeen: null,
    relationType: 'trace-call',
    relationSource: serviceCallSource,
    status: 'active',
    score: null,
    evidenceBadges: [],
    redMetrics
  };
}
const graph: TopologyGraph = {
  apiBacked: true,
  focusEntityId: null,
  depth: 2,
  partial: false,
  partialReasons: [],
  edgePage: { pageIndex: 0, pageSize: 25, totalElements: 3, hasNext: false },
  sourceKinds: [serviceCallSource],
  impactTimeline: [],
  nodes: [node('a', 'shop-ui'), node('b'), node('c', 'shop-api'), node('d')],
  edges: [edge('a', 'b'), edge('b', 'c'), edge('d', 'c')]
};

it('keeps outer scope on display changes and removes it for non-service queries', () => {
  const q = parseTopologyQuery(
    new URLSearchParams(
      'sourceKind=otlp-trace-call&environment=prod&groupBy=team&search=shop&team=UI&nodeOrigin=reported'
    )
  );
  expect(parseTopologyQuery(writeTopologyQuery(q))).toEqual(q);
  expect(changeTopologyScope(q, { environment: 'canary' })).toMatchObject({
    environment: 'canary',
    groupBy: 'team',
    team: 'UI',
    search: 'shop'
  });
  const cleared = changeTopologyScope(q, { sourceKind: 'entity-relation' });
  expect(writeTopologyQuery(cleared).toString()).toBe(
    'depth=1&environment=prod&sourceKind=entity-relation&pageIndex=0'
  );
  expect(visibleServiceCalls(graph, cleared)).toBe(graph);
  expect(visibleServiceCalls(graph, changeTopologyScope(q, { team: undefined })).nodes.map(n => n.id)).toEqual([
    'a',
    'b',
    'c'
  ]);
  expect(visibleServiceCalls(graph, q).nodes).toEqual([]);
});

it('resolves ambiguous names only by exact identity and respects the direction at both depths', () => {
  const duplicate = { ...graph, nodes: [...graph.nodes, node('x', 'shop-api')] };
  const center = { centerService: 'shop-api', direction: 'upstream' as const };
  expect(projectServiceMap(duplicate, center, false).nodes).toEqual([]);
  const scope = { ...center, centerNodeId: 'c' };
  expect(projectServiceMap(duplicate, scope, false).edges.map(e => e.id)).toEqual(['b-c', 'd-c']);
  expect(projectServiceMap(duplicate, { ...scope, depth: 2 }, false).edges.map(e => e.id)).toEqual([
    'a-b',
    'b-c',
    'd-c'
  ]);
  expect(projectServiceMap(duplicate, { ...scope, direction: 'downstream' }, false).edges).toEqual([]);
  const collapsed = projectServiceMap(graph, { search: 'shop' }, false);
  expect(collapsed.hidden).toBe(1);
  expect(collapsed.edges).toEqual([]);
  expect(projectServiceMap(graph, { search: 'shop' }, true).edges.map(e => e.id)).toEqual(['a-b', 'b-c']);
});

it('stops repeated cursors, preserves evidence warnings and does not count repeated nodes or edges twice', () => {
  const first: TopologyGraph = {
    ...graph,
    partial: true,
    partialReasons: ['relation_batch', 'service_profiles'],
    nextCursor: 'next'
  };
  expect(nextMapPage(first, [{ index: 0 }])).toEqual({ index: 0, after: 'next' });
  expect(nextMapPage(first, [{ index: 0 }, { index: 0, after: 'next' }])).toBeUndefined();
  const merged = combinedTopologyPages([
    first,
    { ...graph, nodes: [node('a', 'ignore duplicate'), node('e')], edges: [edge('d', 'c'), edge('c', 'e')] }
  ]);
  expect(merged.nodes.map(n => n.entityName)).toEqual(['shop-ui', 'b', 'shop-api', 'd', 'e']);
  expect(merged.edges).toHaveLength(4);
  expect(merged.partialReasons).toEqual(['service_profiles']);
  expect(merged.partial).toBe(true);
  expect(nextMapPage(merged, [{ index: 0 }])).toBeUndefined();
  const focused = { ...graph, focusEntityId: 42, edgePage: { ...graph.edgePage, hasNext: true } };
  expect(nextMapPage(focused, [{ index: 0 }])).toEqual({ index: 1 });
  expect(nextMapPage(focused, [{ index: 1 }])).toBeUndefined();
});
