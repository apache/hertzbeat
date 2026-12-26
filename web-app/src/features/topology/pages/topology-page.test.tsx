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
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { RouteTimeContext, type SharedTimeValue } from '@/shared/time/time-context';
import { externalPresentation } from '../components/topology-canvas-test-fixtures';
import type { TopologyGraph } from '../model/topology-contract';

const api = vi.hoisted(() => ({ loadTopologyGraph: vi.fn() }));
const canvas = vi.hoisted(() => ({ fit: vi.fn() }));
vi.mock('../api/topology-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/topology-api')>()),
  loadTopologyGraph: api.loadTopologyGraph
}));
vi.mock('../components/topology-canvas', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return {
    TopologyCanvas: forwardRef(function CanvasBoundary(_props, ref) {
      useImperativeHandle(ref, () => ({ fit: canvas.fit }));
      return <div data-testid="topology-canvas" />;
    })
  };
});

import { TopologyPage } from './topology-page';

describe('TopologyPage refresh ownership', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  beforeEach(() => {
    vi.clearAllMocks();
    api.loadTopologyGraph.mockResolvedValue(graph());
  });
  afterEach(cleanup);

  it('requests shared time refresh when the shared revision owns refresh', async () => {
    const requestRefresh = vi.fn();
    renderPage({ ...sharedTime, requestRefresh });
    await screen.findByTestId('topology-canvas');

    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.refresh') }));
    expect(requestRefresh).toHaveBeenCalledOnce();
    expect(api.loadTopologyGraph).toHaveBeenCalledOnce();
  });

  it('refetches through the controller when active queries own refresh', async () => {
    renderPage();
    await screen.findByTestId('topology-canvas');

    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.refresh') }));
    await waitFor(() => expect(api.loadTopologyGraph).toHaveBeenCalledTimes(2));
  });

  it('fits through the mounted canvas handle without changing route scope', async () => {
    renderPage();
    await screen.findByTestId('topology-canvas');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.toolbar.fit') }));
    expect(canvas.fit).toHaveBeenCalledOnce();
  });

  it('names otherwise identical calls by source and falls back to the edge identifier only for ties', async () => {
    const mixed = registeredGraph();
    mixed.sourceKinds = ['entity-relation', 'otlp-trace-call'];
    const relation = mixed.edges[0]!;
    mixed.edges = ['manual', 'otlp-trace-call', 'manual'].map((relationSource, index) => ({
      ...relation,
      id: String(101 + index),
      relationId: 101 + index,
      relationType: 'trace-call',
      relationSource
    }));
    api.loadTopologyGraph.mockResolvedValue(mixed);
    const router = renderPage(null, registeredPath.replace('sourceKind=entity-relation&', ''));
    fireEvent.click(await screen.findByRole('row', { name: /checkout service/ }));
    const details = within(screen.getByRole('complementary'));
    const link = (suffix: string) => details.getByRole('button', { name: 'payments.example · trace-call · ' + suffix });
    expect(link('manual · 101')).toBeVisible();
    expect(link('otlp-trace-call')).toBeVisible();
    fireEvent.click(link('manual · 103'));
    expect(new URLSearchParams(router.state.location.search).get('edgeId')).toBe('103');
    expect(details.getByRole('heading', { level: 4 })).toHaveFocus();
  });

  it('selects the exact external edge from the node without resetting the map or its route scope', async () => {
    api.loadTopologyGraph.mockResolvedValue(registeredGraph());
    const router = renderPage(null, registeredPath);
    const canvas = await screen.findByTestId('topology-canvas');
    fireEvent.click(screen.getByRole('row', { name: /checkout service/ }));
    const details = within(screen.getByRole('complementary'));
    const links = details.getAllByRole('button', { name: /payments\.example/ });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveTextContent('depends_on');
    expect(links[1]).toHaveTextContent('vendor:auth.v2');
    fireEvent.click(links[1]!);
    const params = new URLSearchParams(router.state.location.search);
    expect(params.has('nodeId')).toBe(false);
    expect(Object.fromEntries(params)).toMatchObject({
      edgeId: '102',
      focusEntityId: '1',
      sourceKind: 'entity-relation',
      pageSize: '25',
      start: '1000',
      end: '5000',
      timeZone: 'Asia/Seoul'
    });
    expect(details.getByRole('heading', { level: 4 })).toHaveFocus();
    expect(details.getByText('102')).toBeVisible();
    expect(details.getByText('payments.example')).toBeVisible();
    expect(screen.getByTestId('topology-canvas')).toBe(canvas);
    expect(api.loadTopologyGraph).toHaveBeenCalledOnce();

    const refreshed = registeredGraph();
    refreshed.edges[1]!.relationSource = 'discovery';
    api.loadTopologyGraph.mockResolvedValue(refreshed);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.refresh') }));
    const fit = screen.getByRole('button', { name: i18n.t('topology.toolbar.fit') });
    fit.focus();
    expect(await details.findByText('discovery')).toBeVisible();
    expect(fit).toHaveFocus();
    expect(new URLSearchParams(router.state.location.search).get('edgeId')).toBe('102');
  });

  it('opens the upstream relation from a node deep link with the host as source', async () => {
    api.loadTopologyGraph.mockResolvedValue(registeredGraph());
    const router = renderPage(null, registeredPath + '&nodeId=1');
    const details = within(await screen.findByRole('complementary'));
    const host = details.getByRole('button', { name: /store-host/ });
    expect(host).toHaveTextContent('hosts');
    fireEvent.click(host);
    expect(new URLSearchParams(router.state.location.search).get('edgeId')).toBe('103');
    expect(details.getByRole('heading', { level: 4 })).toHaveFocus();
    expect(details.getByText(i18n.t('topology.detail.source')).closest('tr')).toHaveTextContent('store-host');
    expect(details.getByText(i18n.t('topology.detail.target')).closest('tr')).toHaveTextContent('checkout');
  });

  it('shows the recorded source and status without an empty metrics grid on direct relation entry', async () => {
    api.loadTopologyGraph.mockResolvedValue(registeredGraph());
    renderPage(null, registeredPath + '&edgeId=103');
    const details = within(await screen.findByRole('complementary'));
    expect(details.getByRole('heading', { level: 4 })).not.toHaveFocus();
    expect(details.getByText('confirmed')).toBeVisible();
    expect.soft(details.queryByText(i18n.t('topology.detail.keyMetrics'))).toBeNull();
    expect.soft(details.queryByText(i18n.t('topology.metrics.requestCount'))).toBeNull();
    expect(details.getByText(i18n.t('topology.detail.relationSource')).closest('tr')).toHaveTextContent(/manual/i);
  });
});

const registeredPath =
  '/topology?sourceKind=entity-relation&focusEntityId=1&depth=1&pageSize=25&start=1000&end=5000&timeZone=Asia%2FSeoul';

function registeredGraph(): TopologyGraph {
  const { nodes, edges } = externalPresentation().graph;
  const service = { ...nodes[0]!, id: '1' };
  const host = { ...service, id: '2', entityId: 2, entityName: 'store-host', entityType: 'host', focus: false };
  const relation = { ...edges[0]!, sourceNodeId: service.id, relationSource: 'manual', status: 'confirmed' };
  return {
    ...graph(),
    sourceKinds: ['entity-relation'],
    edgePage: { pageIndex: 0, pageSize: 25, totalElements: 3, hasNext: false },
    nodes: [service, host],
    edges: [
      { ...relation, id: '101', relationId: 101, relationType: 'depends_on' },
      { ...relation, id: '102', relationId: 102, relationType: 'vendor:auth.v2' },
      {
        ...relation,
        id: '103',
        relationId: 103,
        relationType: 'hosts',
        sourceNodeId: host.id,
        sourceEntityId: host.entityId,
        targetNodeId: service.id,
        targetEntityId: service.entityId,
        targetRef: null
      }
    ]
  };
}

function renderPage(time: SharedTimeValue | null = null, path = '/topology') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const router = createMemoryRouter([{ path: '*', element: <TopologyPage /> }], { initialEntries: [path] });
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouteTimeContext.Provider value={time}>
          <RouterProvider router={router} />
        </RouteTimeContext.Provider>
      </QueryClientProvider>
    </I18nextProvider>
  );
  return router;
}

const sharedTime: SharedTimeValue = {
  policy: 'global',
  headerMode: 'global_controls',
  manualRefreshOwner: 'time_revision',
  window: { from: 1000, to: 2000 },
  range: '30m',
  autoRefreshMs: 0,
  remainingMs: null,
  refreshRevision: 0,
  setRange: () => undefined,
  setAutoRefresh: () => undefined,
  commitWindow: () => undefined,
  requestRefresh: () => undefined
};

function graph(): TopologyGraph {
  return {
    apiBacked: true,
    focusEntityId: 1,
    depth: 1,
    partial: false,
    partialReasons: [],
    edgePage: { pageIndex: 0, pageSize: 25, totalElements: 0, hasNext: false },
    sourceKinds: [],
    nodes: [
      {
        id: 'node-1',
        entityId: 1,
        entityName: 'checkout',
        entityType: 'service',
        namespace: 'store',
        environment: 'prod',
        health: 'healthy',
        focus: true,
        evidenceBadges: [],
        redMetrics: {
          requestRatePerSecond: 1,
          requestCount: 1,
          errorRate: 0,
          errorCount: 0,
          latencyP95Ms: 10,
          latencyAvgMs: 5
        }
      }
    ],
    edges: [],
    impactTimeline: []
  };
}
