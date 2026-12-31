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

import { beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ apiMessageGet: vi.fn(), apiMessagePost: vi.fn() }));
vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  ...http
}));

import { ApiMessageError } from '@/core/http/api-message';
import { TopologyContractError } from '../model/topology-model';
import { classifyTopologyError, loadTopologyGraph } from './topology-api';

const graph = {
  apiBacked: true,
  focusEntityId: 10,
  depth: 2,
  partial: true,
  partialReasons: ['entity_seed_limit', 'edge_page'],
  edgePage: {
    pageIndex: 0,
    pageSize: 1,
    totalElements: 2,
    hasNext: true
  },
  sourceKinds: ['entity-relation', 'otlp-trace-call'],
  nodes: [
    {
      id: '10',
      entityId: 10,
      entityName: 'checkout-api',
      entityType: 'service',
      namespace: 'commerce',
      environment: 'prod',
      health: 'warning',
      focus: true,
      evidenceBadges: ['entity-relation'],
      redMetrics: {
        requestRatePerSecond: 1.5,
        requestCount: 30,
        errorRate: null,
        errorCount: null,
        latencyP95Ms: 42,
        latencyAvgMs: null
      }
    },
    {
      id: '20',
      entityId: 20,
      entityName: 'payments-api',
      entityType: 'service',
      namespace: 'commerce',
      environment: 'prod',
      health: 'healthy',
      focus: false,
      evidenceBadges: ['entity-relation'],
      redMetrics: {
        requestRatePerSecond: null,
        requestCount: null,
        errorRate: null,
        errorCount: null,
        latencyP95Ms: null,
        latencyAvgMs: null
      }
    }
  ],
  edges: [
    {
      id: 'trace:10:20',
      relationId: null,
      sourceNodeId: '10',
      targetNodeId: '20',
      sourceEntityId: 10,
      targetEntityId: 20,
      targetRef: 'trace:abc',
      sampleTraceId: 'abc',
      sampleSpanId: null,
      firstSeen: '2026-07-23T10:00:00Z',
      lastSeen: null,
      relationType: 'trace_call',
      relationSource: 'otlp-trace-call',
      status: 'confirmed',
      score: 92,
      evidenceBadges: ['otlp-trace-call'],
      redMetrics: {
        requestRatePerSecond: null,
        requestCount: null,
        errorRate: null,
        errorCount: null,
        latencyP95Ms: null,
        latencyAvgMs: null
      }
    }
  ],
  impactTimeline: [
    {
      id: 'activity:1',
      edgeId: null,
      entityId: 10,
      sourceKind: 'cmdb-manual-label',
      eventType: 'entity-definition',
      title: 'updated',
      detail: 'definition changed',
      actor: 'operator',
      occurredAt: '2026-07-23T10:00:00'
    }
  ]
};

describe('topology API', () => {
  beforeEach(() => vi.clearAllMocks());

  const traceQuery = {
    depth: 2,
    environment: 'prod',
    sourceKind: 'otlp-trace-call',
    window: { from: 1000, to: 2000 },
    hideInternal: false
  } as const;
  const profile = {
    nodeId: '10',
    identity: {
      entityId: '10',
      serviceName: 'checkout-api',
      serviceNamespace: 'commerce',
      deploymentEnvironment: 'prod'
    },
    profile: { technology: 'java', team: null, application: null, healthSource: null, evaluatedAt: null },
    summary: {
      requestRatePerSecond: 2,
      requestCount: 2,
      errorRate: 0,
      errorCount: 0,
      latencyAverageMs: 8,
      latencyP95Ms: 9
    }
  };

  it('hydrates only the focused graph in its exact window without querying the global service overview', async () => {
    const { signal } = new AbortController();
    http.apiMessageGet.mockResolvedValueOnce(graph).mockResolvedValue({ services: [], partial: true });
    http.apiMessagePost.mockResolvedValueOnce({
      services: [{ ...profile, nodeId: 'service:checkout' }],
      partial: false
    });
    const result = await loadTopologyGraph({ ...traceQuery, focusEntityId: 10 }, signal);

    expect(http.apiMessageGet).toHaveBeenCalledTimes(1);
    expect(http.apiMessageGet).toHaveBeenCalledWith(expect.stringContaining('/api/topology?focusEntityId=10&'), {
      signal
    });
    expect(http.apiMessagePost).toHaveBeenCalledTimes(1);
    expect(http.apiMessagePost).toHaveBeenCalledWith(
      '/api/entities/services/observations/map/profiles',
      {
        start: 1000,
        end: 2000,
        hideInternal: false,
        services: [
          { name: 'checkout-api', namespace: 'commerce', environment: 'prod' },
          { name: 'payments-api', namespace: 'commerce', environment: 'prod' }
        ]
      },
      { signal }
    );
    expect(result.nodes).toHaveLength(2);
    expect(result.nodes[0]).toMatchObject({
      id: '10',
      entityId: 10,
      focus: true,
      redMetrics: { requestCount: 2, latencyP95Ms: 9 },
      observation: { name: 'checkout-api', namespace: 'commerce', environment: 'prod', profile: { technology: 'java' } }
    });
    expect(result.edges).toEqual(graph.edges);
  });

  it.each([
    { entityId: null },
    { entityId: '99' },
    { serviceName: 'something-else' },
    { serviceNamespace: 'billing' },
    { deploymentEnvironment: 'stage' }
  ])('rejects a mismatched service profile for a focused resource (%o)', async mismatch => {
    http.apiMessageGet.mockResolvedValueOnce(graph);
    http.apiMessagePost.mockResolvedValueOnce({
      services: [{ ...profile, nodeId: 'service:checkout', identity: { ...profile.identity, ...mismatch } }],
      partial: false
    });
    const result = await loadTopologyGraph({ ...traceQuery, focusEntityId: 10 });
    expect(result.nodes).toHaveLength(2);
    expect(result.nodes[0]?.observation).toBeUndefined();
    expect(result.nodes[0]?.redMetrics.requestCount).toBeNull();
  });

  it('never binds a mismatched deployment just because a returned node ID also names a registered entity', async () => {
    http.apiMessageGet.mockResolvedValueOnce(graph);
    http.apiMessagePost.mockResolvedValueOnce({
      services: [{ ...profile, identity: { ...profile.identity, deploymentEnvironment: 'staging' } }],
      partial: false
    });
    const result = await loadTopologyGraph({ ...traceQuery, focusEntityId: 10 });
    expect(result.nodes[0]?.observation).toBeUndefined();
    expect(result.nodes[0]?.environment).toBe('prod');
  });

  it('retains the focused edges and marks missing service metrics when the batch is unavailable', async () => {
    http.apiMessageGet.mockResolvedValueOnce(graph).mockResolvedValue({ services: [profile], partial: false });
    http.apiMessagePost.mockRejectedValueOnce(new ApiMessageError('unavailable', { status: 503 }));
    const result = await loadTopologyGraph({ ...traceQuery, focusEntityId: 10 });
    expect(result.partialReasons).toContain('service_profiles');
    expect(result.nodes[0]?.redMetrics.requestCount).toBeNull();
    expect(result.edges).toEqual(graph.edges);
  });

  it('still reads the global overview and only batches missing services on an unfocused map', async () => {
    http.apiMessageGet
      .mockResolvedValueOnce({ graph, nextCursor: null, sampleTimes: {} })
      .mockResolvedValueOnce({ services: [profile], partial: false });
    http.apiMessagePost.mockResolvedValueOnce({ services: [], partial: false });
    const result = await loadTopologyGraph(traceQuery);
    expect(http.apiMessageGet).toHaveBeenCalledWith(
      '/api/entities/services/observations/map?start=1000&end=2000&hideInternal=false&environment=prod',
      undefined
    );
    expect(http.apiMessagePost.mock.calls[0]?.[1].services).toEqual([
      { name: 'payments-api', namespace: 'commerce', environment: 'prod' }
    ]);
    expect(result.nodes[0]?.redMetrics.requestCount).toBe(2);
  });

  it('loads observed services and their edge sample time without catalog IDs', async () => {
    const nodes = graph.nodes.map((node, index) => ({ ...node, id: index ? 'peer:b' : 'service:a', entityId: null }));
    const edge = {
      ...graph.edges[0],
      sourceNodeId: 'service:a',
      targetNodeId: 'peer:b',
      sourceEntityId: null,
      targetEntityId: null
    };
    const batch = {
      ...graph,
      nodes,
      edges: [edge],
      partial: false,
      partialReasons: [],
      edgePage: { pageIndex: 0, pageSize: 0, totalElements: 1, hasNext: false }
    };
    http.apiMessagePost.mockResolvedValueOnce({ services: [], partial: false });
    http.apiMessageGet
      .mockResolvedValueOnce({ graph: batch, sampleTimes: { [edge.id!]: 1550 }, nextCursor: null })
      .mockResolvedValueOnce({ services: [], partial: false });
    const result = await loadTopologyGraph({
      sourceKind: 'otlp-trace-call',
      centerService: 'cart',
      centerNamespace: 'shop',
      depth: 2,
      window: { from: 1000, to: 2000 }
    });
    const url = new URL(String(http.apiMessageGet.mock.calls[0]![0]), 'https://example.test');
    expect(url.pathname).toBe('/api/topology/relations');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      centerService: 'cart',
      centerNamespace: 'shop',
      depth: '2'
    });
    expect(result.edges[0]).toMatchObject({ sampleTime: 1550, sourceEntityId: null });
  });

  it('forwards exact explicit filters and AbortSignal through apiMessageGet', async () => {
    http.apiMessageGet.mockResolvedValue(graph);
    const controller = new AbortController();
    await expect(
      loadTopologyGraph(
        {
          focusEntityId: 10,
          depth: 2,
          environment: 'prod',
          sourceKind: 'entity-relation',
          window: { from: 1000, to: 2000 },
          relationType: 'depends_on',
          hideInternal: true,
          pageIndex: 1,
          pageSize: 25
        },
        controller.signal
      )
    ).resolves.toEqual(graph);
    expect(http.apiMessageGet).toHaveBeenCalledWith(
      '/api/topology?focusEntityId=10&depth=2&environment=prod&sourceKind=entity-relation&start=1000&end=2000' +
        '&relationType=depends_on&hideInternal=true&pageIndex=1&pageSize=25',
      { signal: controller.signal }
    );
  });

  it.each([null, ''])('reads absent deployment coordinates emitted for inferred peers as %s', async value => {
    const peer = {
      ...graph.nodes[1],
      entityType: 'postgresql',
      entityName: 'postgresql',
      environment: value,
      namespace: value,
      evidenceBadges: ['otlp-trace-call', 'inferred-peer', 'db.system']
    };
    http.apiMessageGet.mockResolvedValueOnce({ ...graph, nodes: [graph.nodes[0], peer] });
    const result = await loadTopologyGraph({ depth: 1 });
    expect(result.nodes[1]).toMatchObject({ entityName: 'postgresql', environment: '', namespace: '' });
    expect(result.edges).toHaveLength(1);
  });

  it.each([{ namespace: '   ' }, { environment: '  ' }, { entityName: '' }])(
    'rejects malformed node dimensions %o',
    async patch => {
      http.apiMessageGet.mockResolvedValueOnce({ ...graph, nodes: [graph.nodes[0], { ...graph.nodes[1], ...patch }] });
      await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    }
  );

  it('strictly rejects malformed graph and nested metric contracts without substituting an empty graph', async () => {
    const missingCompleteness = { ...graph };
    Reflect.deleteProperty(missingCompleteness, 'partial');
    http.apiMessageGet.mockResolvedValue(missingCompleteness);
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({ ...graph, partialReasons: ['edge_page', 'edge_page'] });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({ ...graph, edgePage: { ...graph.edgePage, hasNext: false } });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({ ...graph, edgePage: { ...graph.edgePage, pageIndex: 2_147_483_648 } });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({ ...graph, edgePage: { ...graph.edgePage, pageSize: 201 } });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({ ...graph, edgePage: { ...graph.edgePage, totalElements: 0 } });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({
      ...graph,
      edges: [],
      edgePage: { pageIndex: 0, pageSize: 2, totalElements: 10, hasNext: true }
    });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({ ...graph, unexpected: true });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({ ...graph, apiBacked: false });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({
      ...graph,
      nodes: [{ ...graph.nodes[0], redMetrics: { ...graph.nodes[0]!.redMetrics, requestCount: -1 } }]
    });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({ ...graph, edges: [{ ...graph.edges[0], targetRef: ' ' }] });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
    http.apiMessageGet.mockResolvedValue({
      ...graph,
      edges: [{ ...graph.edges[0], score: Number.MAX_SAFE_INTEGER + 1 }]
    });
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
  });

  it('classifies failures without retaining raw server messages', () => {
    expect(classifyTopologyError(new ApiMessageError('private', { status: 403 }))).toEqual({ kind: 'permission' });
    expect(classifyTopologyError(new ApiMessageError('secret', { code: 15 }))).toEqual({ kind: 'unavailable' });
    expect(classifyTopologyError(new ApiMessageError('offline', { cause: new Error('socket') }))).toEqual({
      kind: 'unavailable'
    });
    expect(classifyTopologyError(new TopologyContractError())).toEqual({ kind: 'contract' });
    expect(classifyTopologyError(new Error('bad'))).toEqual({ kind: 'error' });
  });
});

describe('topology graph invariants', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [
      'complete unpaged evidence',
      {
        ...graph,
        partial: false,
        partialReasons: [],
        edgePage: { pageIndex: 0, pageSize: 0, totalElements: 1, hasNext: false }
      }
    ],
    [
      'entity-limited but edge-complete evidence',
      {
        ...graph,
        partial: true,
        partialReasons: ['entity_seed_limit'],
        edgePage: { pageIndex: 0, pageSize: 0, totalElements: 1, hasNext: false }
      }
    ],
    [
      'first incomplete edge page',
      {
        ...graph,
        partial: true,
        partialReasons: ['edge_page']
      }
    ],
    [
      'last page after earlier edge evidence',
      {
        ...graph,
        partial: true,
        partialReasons: ['edge_page'],
        edgePage: { pageIndex: 1, pageSize: 1, totalElements: 2, hasNext: false }
      }
    ]
  ])('accepts honest completeness boundary: %s', async (_name, validGraph) => {
    http.apiMessageGet.mockResolvedValue(validGraph);
    await expect(loadTopologyGraph({ depth: 1 })).resolves.toMatchObject(validGraph);
  });

  it.each([
    ['partial flag without reasons', { ...graph, partialReasons: [] }],
    ['reasons without partial flag', { ...graph, partial: false }],
    ['noncanonical reason order', { ...graph, partialReasons: ['edge_page', 'entity_seed_limit'] }],
    [
      'later page without edge reason',
      {
        ...graph,
        partial: false,
        partialReasons: [],
        edgePage: { pageIndex: 1, pageSize: 1, totalElements: 2, hasNext: false }
      }
    ],
    [
      'edge reason without page evidence',
      {
        ...graph,
        partial: true,
        partialReasons: ['edge_page'],
        edgePage: { pageIndex: 0, pageSize: 0, totalElements: 1, hasNext: false }
      }
    ]
  ])('rejects dishonest completeness boundary: %s', async (_name, invalidGraph) => {
    http.apiMessageGet.mockResolvedValue(invalidGraph);
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
  });

  it.each([
    ['duplicate node IDs', { ...graph, nodes: [...graph.nodes, { ...graph.nodes[0] }] }],
    ['duplicate edge IDs', { ...graph, edges: [...graph.edges, { ...graph.edges[0] }] }],
    ['missing source node', { ...graph, edges: [{ ...graph.edges[0], sourceNodeId: 'missing' }] }],
    ['missing target node', { ...graph, edges: [{ ...graph.edges[0], targetNodeId: 'missing' }] }]
  ])('rejects graph invariant violation: %s', async (_name, invalidGraph) => {
    http.apiMessageGet.mockResolvedValue(invalidGraph);
    await expect(loadTopologyGraph({ depth: 1 })).rejects.toBeInstanceOf(TopologyContractError);
  });

  it('allows an honest graph whose focus entity is not present', async () => {
    http.apiMessageGet.mockResolvedValue({ ...graph, focusEntityId: 999 });
    await expect(loadTopologyGraph({ depth: 1 })).resolves.toMatchObject({ focusEntityId: 999 });
  });
});
