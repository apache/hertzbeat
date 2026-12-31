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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import styles from '../components/topology-page.module.css';
import { serviceCallSource } from '../model/topology-model';
import { topologyG6Data } from '../runtime/topology-g6-data';
import type { useTopologyG6Runtime } from '../runtime/use-topology-g6-runtime';
import { TopologyPage } from './topology-page';

const http = vi.hoisted(() => ({ apiMessageGet: vi.fn(), apiMessagePost: vi.fn() }));
const canvas = vi.hoisted(() => vi.fn<typeof useTopologyG6Runtime>());
vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  ...http
}));
vi.mock('../runtime/use-topology-g6-runtime', () => ({ useTopologyG6Runtime: canvas }));
vi.mock('./service-map-trend-panel', () => ({ ServiceMapTrendPanel: () => null }));
vi.mock('./observed-service-context', () => ({
  ObservedServiceContext: ({ children }: React.PropsWithChildren) => children,
  ServiceSettingsEditor: () => null
}));

const cursor = '00000000-0000-4000-8000-000000000001.d' + '0'.repeat(64);
const isolated = {
  nodeId: 'isolated',
  identity: { entityId: null, serviceName: 'isolated', serviceNamespace: 'shop', deploymentEnvironment: 'prod' },
  profile: { technology: 'java', team: null, application: null, healthSource: null, evaluatedAt: null },
  summary: null
};
const noProfiles = { services: [], partial: false };

beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
beforeEach(() => {
  vi.clearAllMocks();
  canvas.mockReturnValue({ fit: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn() });
  http.apiMessageGet.mockReset();
  http.apiMessagePost.mockResolvedValue(noProfiles);
});
afterEach(cleanup);

it('reserves space for the full-page call controls and remeasures a wrapped legend on fit', async () => {
  http.apiMessageGet.mockResolvedValueOnce(batch(26)).mockResolvedValueOnce({ services: [isolated], partial: false });
  renderMap();
  await waitFor(() => expect(canvas).toHaveBeenCalled());
  const padding = current().callbacks.getFitPadding;
  expect(padding?.()).toEqual([56, 12]);
  const legend = document.querySelector('.' + styles.canvasLegend);
  expect(legend).toBeInTheDocument();
  Object.defineProperty(legend, 'offsetHeight', { value: 74 });
  expect(padding?.()).toEqual([94, 12]);
  expect(current().presentation.graph.nodes).toHaveLength(28);
  expect(current().presentation.graph.edges).toHaveLength(26);
});

it('keeps all calls, isolated services and the deep-linked edge on the map while paging evidence', async () => {
  http.apiMessageGet.mockResolvedValueOnce(batch(26)).mockResolvedValueOnce({ services: [isolated], partial: false });
  const params = renderMap('&edgeId=call-26');
  await waitFor(() => expect(canvas).toHaveBeenCalled());
  const first = current().presentation;
  expect(first.graph.edges).toHaveLength(26);
  const drawing = topologyG6Data(first, current().interaction, current().palette);
  expect(drawing.edges).toHaveLength(26);
  expect(drawing.nodes).toHaveLength(28);
  expect(drawing.nodes).toContainEqual(expect.objectContaining({ id: 'isolated' }));
  expect(first.graph.edges.at(-1)).toMatchObject({ id: 'call-26', sampleTime: 1550 });
  expect(first.summary).toMatchObject({ nodeCount: 28, edgeCount: 26, partial: false, partialReasons: [] });
  expect(current().interaction.selected).toEqual({ kind: 'edge', edgeId: 'call-26' });
  expect(rows()).toHaveLength(52);
  expect(screen.getByText(i18n.t('topology.pagination.total', { total: 26 }))).toBeInTheDocument();
  expect(rows()).toContain('node:isolated');
  expect(rows()).not.toContain('node:worker-26');
  expect(rows()).not.toContain('edge:call-26');
  fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.pagination.next') }));
  await waitFor(() => expect(rows()).toEqual(['node:checkout', 'node:worker-26', 'edge:call-26']));
  expect(params().get('pageIndex')).toBe('1');
  expect(params().get('edgeId')).toBe('call-26');
  expect(current().presentation.graphStructureKey).toBe(first.graphStructureKey);
  expect(current().interaction.selected).toEqual({ kind: 'edge', edgeId: 'call-26' });
  expect(screen.getByRole('button', { name: i18n.t('topology.pagination.next') })).toBeDisabled();
  expect(http.apiMessageGet).toHaveBeenCalledTimes(2);
  expect(http.apiMessagePost).toHaveBeenCalledOnce();
});

it('retires a selected call only when a refresh removes it and keeps the smaller graph on an empty page', async () => {
  const refreshed = batch(1);
  refreshed.sampleTimes['call-1'] = 1800;
  http.apiMessageGet
    .mockResolvedValueOnce(batch(2))
    .mockResolvedValueOnce(noProfiles)
    .mockResolvedValueOnce(refreshed)
    .mockResolvedValueOnce(noProfiles);
  const params = renderMap('&pageIndex=1&pageSize=1&edgeId=call-2');
  await waitFor(() => expect(canvas).toHaveBeenCalled());
  expect(current().interaction.selected).toEqual({ kind: 'edge', edgeId: 'call-2' });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('common.refresh') }));
  await waitFor(() => expect(params().has('edgeId')).toBe(false));
  expect(current().presentation.graph.edges).toMatchObject([{ id: 'call-1', sampleTime: 1800 }]);
  expect(rows()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.pagination.previous') }));
  await waitFor(() => expect(rows()).toEqual(['node:checkout', 'node:worker-1', 'edge:call-1']));
  expect(http.apiMessageGet).toHaveBeenCalledTimes(4);
});

it('projects search across the batch before counting and paging the visible evidence', async () => {
  http.apiMessageGet.mockResolvedValueOnce(batch(2)).mockResolvedValueOnce(noProfiles);
  renderMap('&pageSize=1&search=worker-2');
  await waitFor(() => expect(rows()).toEqual(['node:worker-2']));
  expect(screen.getByText(i18n.t('topology.pagination.total', { total: 0 }))).toBeInTheDocument();
  expect(current().presentation.summary).toMatchObject({ nodeCount: 1, edgeCount: 0, partial: false });
});

it('keeps a direct evidence page local and follows a storage cursor only on request', async () => {
  http.apiMessageGet
    .mockResolvedValueOnce(batch(2, cursor))
    .mockResolvedValueOnce(noProfiles)
    .mockResolvedValueOnce(batch(0));
  const params = renderMap('&pageIndex=1&pageSize=1');
  await waitFor(() => expect(canvas).toHaveBeenCalled());
  expect(rows()).toEqual(['node:checkout', 'node:worker-2', 'edge:call-2']);
  expect(current().presentation.summary).toMatchObject({ edgeCount: 2, partialReasons: ['relation_batch'] });
  expect(http.apiMessageGet).toHaveBeenCalledTimes(2);
  const first = String(http.apiMessageGet.mock.calls[0]![0]);
  expect(first).toMatch(/^\/api\/topology\/relations\?/u);
  expect(first).not.toMatch(/after=|pageSize=|pageIndex=/u);
  fireEvent.click(screen.getByRole('button', { name: i18n.t('topology.detail.loadRelations') }));
  await screen.findByRole('button', { name: i18n.t('topology.detail.firstBatch') });
  expect(screen.getByRole('status')).toHaveTextContent(i18n.t('topology.evidence.empty'));
  expect(screen.queryByText(i18n.t('topology.evidence.emptyCalls'))).toBeNull();
  expect(Object.fromEntries(params())).toMatchObject({ start: '1000', end: '2000', after: cursor, pageIndex: '0' });
  expect(http.apiMessageGet).toHaveBeenCalledTimes(3);
  expect(http.apiMessageGet.mock.calls[2]![0]).toContain('after=' + cursor);
  expect(http.apiMessagePost).toHaveBeenCalledOnce();
});

it('limits an empty search to the last batch and restores the filtered first batch', async () => {
  const last = batch(1);
  Object.assign(last.graph.nodes[1]!, { id: 'other', entityName: 'other' });
  Object.assign(last.graph.edges[0]!, { id: 'call-other', targetNodeId: 'other' });
  last.sampleTimes = { 'call-other': 1550 };
  http.apiMessageGet
    .mockResolvedValueOnce(batch(2, cursor))
    .mockResolvedValueOnce(noProfiles)
    .mockResolvedValueOnce(last)
    .mockResolvedValueOnce(batch(2, cursor))
    .mockResolvedValueOnce(noProfiles);
  const params = renderMap('&search=worker-&timeZone=UTC');
  const next = await screen.findByRole('button', { name: i18n.t('topology.detail.loadRelations') });
  expect(rows()).toContain('edge:call-2');
  fireEvent.click(next);
  const first = await screen.findByRole('button', { name: i18n.t('topology.detail.firstBatch') });
  expect(screen.getByRole('status')).toHaveTextContent(i18n.t('topology.evidence.empty'));
  expect(screen.getByRole('button', { name: i18n.t('topology.evidence.clearScope') })).toBeEnabled();
  fireEvent.click(first);
  await waitFor(() => expect(rows()).toContain('edge:call-2'));
  expect(params().has('after')).toBe(false);
  expect(Object.fromEntries(params())).toMatchObject({
    search: 'worker-',
    start: '1000',
    end: '2000',
    timeZone: 'UTC'
  });
});

it('opens the selected dependency from the second inspector page and returns to the same service map', async () => {
  http.apiMessageGet.mockResolvedValueOnce(batch(33, cursor)).mockResolvedValueOnce(noProfiles);
  http.apiMessagePost.mockImplementation((path: string) =>
    Promise.resolve(path.endsWith('/dependency-trends') ? [] : noProfiles)
  );
  const router = renderMapRouter('&pageIndex=1&pageSize=25&timeZone=UTC');
  const service = await screen.findByRole('row', { name: /checkout service/iu });
  fireEvent.keyDown(service, { key: 'Enter' });
  const heading = i18n.t('topology.detail.downstream', { count: 33 });
  const nav = await screen.findByRole('navigation', { name: heading });
  expect(screen.getByText(i18n.t('topology.evidence.empty'))).toBeInTheDocument();
  expect(current().interaction.selected).toEqual({ kind: 'node', nodeId: 'checkout' });
  const original = router.state.location.search;
  const evidence = rows();
  const trendRequests = () =>
    http.apiMessagePost.mock.calls.filter(([path]) => String(path).endsWith('/dependency-trends'));
  expect(trendRequests()).toHaveLength(1);
  fireEvent.click(within(nav).getByTitle('2'));
  expect(trendRequests()).toHaveLength(2);
  expect(router.state.location.search).toBe(original);
  expect(rows()).toEqual(evidence);
  fireEvent.click(screen.getByRole('link', { name: 'worker-33' }));
  await waitFor(() => expect(current().interaction.selected).toEqual({ kind: 'edge', edgeId: 'call-33' }));
  expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toMatchObject({
    edgeId: 'call-33',
    pageIndex: '1',
    pageSize: '25',
    timeZone: 'UTC'
  });
  await act(async () => router.navigate(-1));
  expect(router.state.location.search).toBe(original);
  expect(current().interaction.selected).toEqual({ kind: 'node', nodeId: 'checkout' });
  expect(current().presentation.graph.edges).toHaveLength(33);
  expect(rows()).toEqual(evidence);
  expect(http.apiMessageGet).toHaveBeenCalledTimes(2);
});

it('keeps a service observed without calls on the map and in first-page evidence', async () => {
  http.apiMessageGet.mockResolvedValueOnce(batch(0)).mockResolvedValueOnce({ services: [isolated], partial: false });
  renderMap();
  await waitFor(() => expect(canvas).toHaveBeenCalled());
  expect(current().presentation.summary).toMatchObject({ nodeCount: 1, edgeCount: 0, partial: false });
  expect(rows()).toEqual(['node:isolated']);
  expect(http.apiMessagePost).not.toHaveBeenCalled();
});

it.each(['global', 'filtered'])('keeps the %s empty map scoped to service calls', async scope => {
  http.apiMessageGet.mockResolvedValueOnce(batch(0)).mockResolvedValueOnce(noProfiles);
  const filtered = scope === 'filtered';
  const params = renderMap(filtered ? '&environment=prod&timeZone=UTC' : '');
  await screen.findByRole('button', { name: i18n.t('topology.evidence.configureTelemetry') });
  expect(screen.getByRole('status')).toHaveTextContent(i18n.t('topology.evidence.emptyCalls'));
  expect(screen.queryByRole('button', { name: i18n.t('topology.evidence.discoverResources') })).toBeNull();
  expect(screen.getByRole('button', { name: i18n.t('common.refresh') })).toBeEnabled();
  const clear = screen.queryByRole('button', { name: i18n.t('topology.evidence.clearScope') });
  if (filtered) {
    http.apiMessageGet.mockResolvedValueOnce(batch(0)).mockResolvedValueOnce(noProfiles);
    fireEvent.click(clear!);
    await waitFor(() => expect(params().has('environment')).toBe(false));
    expect(Object.fromEntries(params())).toMatchObject({
      sourceKind: serviceCallSource,
      start: '1000',
      end: '2000',
      timeZone: 'UTC'
    });
  } else expect(clear).toBeNull();
});

function renderMap(suffix = '') {
  const router = renderMapRouter(suffix);
  return () => new URLSearchParams(router.state.location.search);
}

function renderMapRouter(suffix: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const entry = '/topology?sourceKind=otlp-trace-call&start=1000&end=2000' + suffix;
  const router = createMemoryRouter([{ path: '*', element: <TopologyPage /> }], { initialEntries: [entry] });
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  );
  return router;
}

function current() {
  return canvas.mock.lastCall![1];
}

function rows() {
  return Array.from(document.querySelectorAll('#topology-evidence-table [data-row-key]'), row =>
    row.getAttribute('data-row-key')
  );
}

function batch(count: number, nextCursor: string | null = null) {
  const redMetrics = {
    requestRatePerSecond: null,
    requestCount: null,
    errorRate: null,
    errorCount: null,
    latencyP95Ms: null,
    latencyAvgMs: null
  };
  const nodes = Array.from({ length: count ? count + 1 : 0 }, (_, index) => {
    const id = index ? 'worker-' + index : 'checkout';
    return {
      id,
      entityName: id,
      entityId: null,
      entityType: 'service',
      namespace: 'shop',
      environment: 'prod',
      health: 'unknown',
      focus: false,
      evidenceBadges: [serviceCallSource],
      redMetrics
    };
  });
  const edges = nodes.slice(1).map((target, index) => ({
    id: 'call-' + (index + 1),
    relationId: null,
    sourceNodeId: 'checkout',
    targetNodeId: target.id,
    sourceEntityId: null,
    targetEntityId: null,
    targetRef: null,
    sampleTraceId: null,
    sampleSpanId: null,
    firstSeen: null,
    lastSeen: null,
    relationType: 'trace-call',
    relationSource: serviceCallSource,
    status: 'active',
    score: 95,
    evidenceBadges: [serviceCallSource],
    redMetrics: { ...redMetrics, requestCount: 1, requestRatePerSecond: 1, errorCount: 0, errorRate: 0 }
  }));
  return {
    graph: {
      apiBacked: true,
      focusEntityId: null,
      depth: 1,
      partial: false,
      partialReasons: [],
      edgePage: { pageIndex: 0, pageSize: 0, totalElements: count, hasNext: false },
      sourceKinds: [serviceCallSource],
      nodes,
      edges,
      impactTimeline: []
    },
    nextCursor,
    sampleTimes: Object.fromEntries(edges.map(edge => [edge.id, 1550]))
  };
}
