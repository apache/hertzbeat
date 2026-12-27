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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiMessageError } from '@/core/http/api-message';
import { applicationRoutePaths, entityRoutePaths } from '@/shared/navigation/app-paths';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { TopologyGraph } from '../model/topology-contract';
import { TopologyContractError } from '../model/topology-model';

const api = vi.hoisted(() => ({ loadTopologyGraph: vi.fn() }));
vi.mock('../api/topology-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/topology-api')>()),
  loadTopologyGraph: api.loadTopologyGraph
}));

import { useTopologyPageController } from './use-topology-page-controller';

describe('topology page controller evidence and time scope', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.loadTopologyGraph.mockResolvedValue(topologyGraph(['1']));
  });
  afterEach(cleanup);

  it('prefers an exact URL window over the effective shared window and forwards AbortSignal', async () => {
    const view = renderController('/topology?depth=2&start=1000&end=2000', { from: 3000, to: 4000 }, 4);
    await waitFor(() => expect(view.current().state.evidence.kind).toBe('ready'));
    expect(api.loadTopologyGraph).toHaveBeenCalledWith(
      { depth: 2, pageIndex: 0, pageSize: 25, window: { from: 1000, to: 2000 } },
      expect.any(AbortSignal)
    );
  });

  it('uses the effective shared window only when the URL has no exact window', async () => {
    const view = renderController('/topology?depth=1', { from: 3000, to: 4000 }, 2);
    await waitFor(() => expect(view.current().state.evidence.kind).toBe('ready'));
    expect(api.loadTopologyGraph).toHaveBeenCalledWith(
      { depth: 1, pageIndex: 0, pageSize: 25, window: { from: 3000, to: 4000 } },
      expect.any(AbortSignal)
    );
  });

  it('keeps the cursor page investigation window through first batch and later shared-window slides', async () => {
    const cursor = `00000000-0000-4000-8000-000000000001.d${'0'.repeat(64)}`;
    const view = renderController(`/topology?sourceKind=otlp-trace-call&centerService=cart&after=${cursor}`, {
      from: 3_000,
      to: 4_000
    });
    await waitFor(() => expect(view.current().state.evidence.kind).toBe('ready'));
    expect(view.current().state.query?.window).toEqual({ from: 3_000, to: 4_000 });

    act(() =>
      view.current().actions.changeScope({
        after: cursor,
        window: view.current().state.query?.window
      })
    );
    await waitFor(() => expect(new URLSearchParams(view.router.state.location.search).get('start')).toBe('3000'));
    expect(new URLSearchParams(view.router.state.location.search).get('end')).toBe('4000');
    const callsBeforeSlide = api.loadTopologyGraph.mock.calls.length;

    act(() => view.slideWindow({ from: 5_000, to: 6_000 }));
    expect(api.loadTopologyGraph.mock.calls).toHaveLength(callsBeforeSlide);
    expect(api.loadTopologyGraph.mock.lastCall?.[0]).toMatchObject({
      after: cursor,
      window: { from: 3_000, to: 4_000 }
    });

    act(() => view.current().actions.changeScope({ after: undefined }));
    await waitFor(() => expect(new URLSearchParams(view.router.state.location.search).get('after')).toBeNull());
    expect(new URLSearchParams(view.router.state.location.search).get('start')).toBe('3000');
    expect(new URLSearchParams(view.router.state.location.search).get('end')).toBe('4000');
    await waitFor(() =>
      expect(api.loadTopologyGraph.mock.lastCall?.[0]).toMatchObject({
        window: { from: 3_000, to: 4_000 }
      })
    );
  });

  it('fails an incomplete URL window closed as contract without a request', () => {
    const view = renderController('/topology?start=1000', { from: 3000, to: 4000 });
    expect(view.current().state.evidence.kind).toBe('contract');
    expect(api.loadTopologyGraph).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiMessageError('private permission', { status: 403 }), 'permission'],
    [new ApiMessageError('private offline', { status: 503 }), 'unavailable'],
    [new TopologyContractError(), 'contract'],
    [new Error('private failure'), 'error']
  ] as const)('models a redacted %s failure', async (reason, kind) => {
    api.loadTopologyGraph.mockRejectedValue(reason);
    const view = renderController('/topology');
    await waitFor(() => expect(view.current().state.evidence.kind).toBe(kind));
    expect(view.current().state.evidence).toEqual({ kind });
  });

  it('distinguishes loading, honest empty, and ready graph evidence', async () => {
    const pending = deferred<TopologyGraph>();
    api.loadTopologyGraph.mockReturnValueOnce(pending.promise);
    const view = renderController('/topology');
    expect(view.current().state.evidence.kind).toBe('loading');
    act(() => pending.resolve(topologyGraph([])));
    await waitFor(() => expect(view.current().state.evidence.kind).toBe('empty'));
    view.unmount();

    api.loadTopologyGraph.mockResolvedValue(topologyGraph(['1']));
    const ready = renderController('/topology');
    await waitFor(() => expect(ready.current().state.evidence.kind).toBe('ready'));
  });

  it('distinguishes global no-evidence from a constrained no-result scope', async () => {
    api.loadTopologyGraph.mockResolvedValue(topologyGraph([]));
    const global = renderController('/topology');
    await waitFor(() => expect(global.current().state.evidence).toMatchObject({ kind: 'empty', scope: 'global' }));
    global.unmount();

    const constrained = renderController('/topology?focusEntityId=7&environment=prod&sourceKind=otel');
    await waitFor(() =>
      expect(constrained.current().state.evidence).toMatchObject({ kind: 'empty', scope: 'filtered' })
    );
  });

  it('owns the central resource discovery and telemetry intake destinations', async () => {
    const view = renderController('/topology');
    await waitFor(() => expect(view.current().state.evidence.kind).toBe('ready'));

    act(() => view.current().actions.discoverResources());
    await waitFor(() => expect(view.router.state.location.pathname).toBe(entityRoutePaths.discovery));
    await act(() => view.router.navigate('/topology'));
    act(() => view.current().actions.configureTelemetry());
    await waitFor(() => expect(view.router.state.location.pathname).toBe(applicationRoutePaths.instrumentation));
    view.unmount();
  });

  it('keeps an empty partial edge page ready so the operator can return to previous evidence', async () => {
    api.loadTopologyGraph.mockResolvedValue({
      ...topologyGraph([]),
      partial: true,
      partialReasons: ['edge_page'],
      edgePage: { pageIndex: 2, pageSize: 25, totalElements: 30, hasNext: false }
    });
    const view = renderController('/topology?pageIndex=2&pageSize=25');
    await waitFor(() => expect(view.current().state.evidence.kind).toBe('ready'));
  });

  it('updates upstream query fields through the canonical model and resets pagination', async () => {
    const view = renderController(
      '/topology?focusEntityId=7&depth=1&environment=prod&sourceKind=otel&relationType=calls&hideInternal=false&pageIndex=4&pageSize=25'
    );
    await waitFor(() => expect(view.current().state.evidence.kind).toBe('ready'));

    act(() => view.current().actions.changeScope({ depth: 2, environment: 'stage', hideInternal: true }));
    await waitFor(() =>
      expect(view.router.state.location.search).toBe(
        '?focusEntityId=7&depth=2&environment=stage&sourceKind=otel&relationType=calls&hideInternal=true&pageIndex=0&pageSize=25'
      )
    );
  });

  it('changes pagination without serializing the inherited shared window', async () => {
    const view = renderController('/topology?depth=1&pageIndex=2&pageSize=25', { from: 3000, to: 4000 });
    await waitFor(() => expect(view.current().state.evidence.kind).toBe('ready'));

    act(() => view.current().actions.changePage(3, 50));
    await waitFor(() => expect(view.router.state.location.search).toBe('?depth=1&pageIndex=3&pageSize=50'));
    expect(view.router.state.location.search).not.toContain('start=');
  });

  it('opens an entity with the exact safe topology pathname and query as return context', async () => {
    const view = renderController(
      '/topology?focusEntityId=7&depth=2&environment=prod&sourceKind=otel&relationType=calls' +
        '&hideInternal=true&pageIndex=3&pageSize=50&token=private'
    );
    await waitFor(() => expect(view.current().state.evidence.kind).toBe('ready'));

    act(() => view.current().actions.openEntity(7));

    await waitFor(() => expect(view.router.state.location.pathname).toBe('/entities/7'));
    expect(new URLSearchParams(view.router.state.location.search).get('returnTo')).toBe(
      '/topology?focusEntityId=7&depth=2&environment=prod&sourceKind=otel&relationType=calls' +
        '&hideInternal=true&pageIndex=3&pageSize=50'
    );
    expect(view.router.state.location.search).not.toContain('private');
  });
});

describe('topology page controller lifecycle', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('aborts pending fetch work on unmount without settling local state', async () => {
    const pending = deferred<TopologyGraph>();
    let signal: AbortSignal | undefined;
    api.loadTopologyGraph.mockImplementation((_query, requestSignal) => {
      signal = requestSignal;
      return pending.promise;
    });
    const view = renderController('/topology');
    await waitFor(() => expect(signal).toBeDefined());

    view.unmount();
    await waitFor(() => expect(signal?.aborted).toBe(true));
    act(() => pending.resolve(topologyGraph(['1'])));
  });
});

function renderController(entry: string, effectiveWindow?: ExactTimeWindow, refreshRevision = 0) {
  let controller: ReturnType<typeof useTopologyPageController> | undefined;
  let setEffectiveWindow: ((window: ExactTimeWindow | undefined) => void) | undefined;
  function Probe() {
    const [window, setWindow] = useState<ExactTimeWindow | undefined>(effectiveWindow);
    setEffectiveWindow = setWindow;
    controller = useTopologyPageController({
      ...(window ? { effectiveWindow: window } : {}),
      refreshRevision
    });
    return null;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const router = createMemoryRouter([{ path: '*', element: <Probe /> }], { initialEntries: [entry] });
  const rendered = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  return {
    client,
    router,
    unmount: rendered.unmount,
    current: () => {
      if (!controller) throw new Error('controller not mounted');
      return controller;
    },
    slideWindow: (window: ExactTimeWindow | undefined) => {
      if (!setEffectiveWindow) throw new Error('controller not mounted');
      setEffectiveWindow(window);
    }
  };
}

function topologyGraph(nodeIds: string[]): TopologyGraph {
  return {
    apiBacked: true,
    focusEntityId: nodeIds[0] ? Number(nodeIds[0]) : null,
    depth: 1,
    partial: false,
    partialReasons: [],
    edgePage: { pageIndex: 0, pageSize: 25, totalElements: 0, hasNext: false },
    sourceKinds: [],
    nodes: nodeIds.map(topologyNode),
    edges: [],
    impactTimeline: []
  };
}

function topologyNode(id: string): TopologyGraph['nodes'][number] {
  return {
    id,
    entityId: Number(id),
    entityName: `service-${id}`,
    entityType: 'service',
    namespace: 'default',
    environment: 'prod',
    health: 'healthy',
    focus: id === '1',
    evidenceBadges: [],
    redMetrics: {
      requestRatePerSecond: null,
      requestCount: null,
      errorRate: null,
      errorCount: null,
      latencyP95Ms: null,
      latencyAvgMs: null
    }
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(next => {
    resolve = next;
  });
  return { promise, resolve };
}
