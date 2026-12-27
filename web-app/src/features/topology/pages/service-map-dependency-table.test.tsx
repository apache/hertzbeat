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
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { ApiMessageError } from '@/core/http/api-message';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { externalPresentation } from '../components/topology-canvas-test-fixtures';
import type { DependencyBatch } from '../model/dependency-trend';
import { visibleServiceCalls } from '../model/service-map-projection';
import type { TopologyGraph } from '../model/topology-contract';
import { resolveTopologyInspectorSelection } from '../model/topology-inspector-model';
import { serviceCallSource, type TopologyQuery } from '../model/topology-model';
import { buildTopologyPresentation } from '../model/topology-view-model';
import { ObservedCalls } from './service-map-dependency-table';

type Post = (path: string, request: DependencyBatch, options: { signal: AbortSignal }) => Promise<unknown>;
const post = vi.hoisted(() => vi.fn<Post>());
vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  apiMessagePost: post
}));

const query: TopologyQuery = {
  sourceKind: serviceCallSource,
  depth: 1,
  window: { from: 1000, to: 5000 },
  timeZone: 'Asia/Shanghai',
  hideInternal: false,
  pageIndex: 2,
  pageSize: 25
};
const cursor = '00000000-0000-4000-8000-000000000001.d' + '0'.repeat(64);

beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
beforeEach(() => {
  post.mockReset().mockResolvedValue([]);
});
afterEach(cleanup);

it('starts just one trend request for 1500 downstream calls before any response arrives', () => {
  post.mockImplementation(() => new Promise(() => {}));
  renderCalls(selectedNode(1500));
  expect(post).toHaveBeenCalledTimes(1);
  const [path, request] = post.mock.calls[0]!;
  expect(path).toBe('/api/entities/services/observations/dependency-trends');
  expect(request).toMatchObject({ start: 1000, end: 5000, hideInternal: false });
  expect(request.calls).toHaveLength(32);
  expect(request.calls.at(-1)?.target.name).toBe('out-32');
  expect(screen.getByText(i18n.t('topology.detail.downstream', { count: 1500 }))).toBeInTheDocument();
  expect(screen.getAllByRole('link')).toHaveLength(32);
  expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true');
  fireEvent.click(screen.getByTitle('47'));
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0]![2].signal.aborted).toBe(true);
  expect(post.mock.calls[1]![1].calls).toHaveLength(28);
  expect(screen.getByRole('link', { name: 'out-1500' })).toHaveAttribute(
    'href',
    expect.stringContaining('edgeId=call-out-1500')
  );
  expect(screen.getAllByRole('link')).toHaveLength(28);
});

it('limits both empty directions to the batch, including the last cursor, until the graph is complete', () => {
  const view = renderCalls(selectedNode(0, { partial: true }));
  expect(screen.queryAllByText(i18n.t('serviceMap.noCalls'))).toHaveLength(0);
  expect(screen.getAllByText(i18n.t('topology.evidence.empty'))).toHaveLength(2);
  view.update(selectedNode(0), { ...query, after: cursor });
  expect(screen.getAllByText(i18n.t('topology.evidence.empty'))).toHaveLength(2);
  const filtered = selectedNode(1, { search: 'checkout' });
  view.update(filtered, { ...query, search: 'checkout' });
  expect(screen.getAllByText(i18n.t('topology.evidence.empty'))).toHaveLength(2);
  view.update(selectedNode(0), query);
  expect(screen.getAllByText(i18n.t('serviceMap.noCalls'))).toHaveLength(2);
  expect(post).not.toHaveBeenCalled();
});

it('pages each direction independently by keyboard and keeps the edge handoff on the evidence page', () => {
  const selected = selectedNode(33, { incoming: 34 });
  const view = renderCalls(selected, { ...query, after: cursor });
  expect(post.mock.calls.map(([, batch]) => batch.calls.length)).toEqual([32, 32]);
  const upstream = screen.getByRole('navigation', { name: i18n.t('topology.detail.upstream', { count: 34 }) });
  const page = within(upstream).getByTitle('2');
  page.focus();
  expect(page).toHaveFocus();
  fireEvent.keyDown(page, { key: 'Enter' });
  expect(post).toHaveBeenCalledTimes(3);
  expect(post.mock.calls[2]![1].calls[0]).toMatchObject({ source: { name: 'in-33' }, target: { name: 'checkout' } });
  expect(screen.getByText('out-32')).toBeInTheDocument();
  expect(screen.queryByText('in-1')).toBeNull();
  const downstream = screen.getByRole('navigation', { name: i18n.t('topology.detail.downstream', { count: 33 }) });
  fireEvent.click(within(downstream).getByTitle('2'));
  expect(post).toHaveBeenCalledTimes(4);
  expect(post.mock.calls[3]![1].calls[0]).toMatchObject({ source: { name: 'checkout' }, target: { name: 'out-33' } });
  view.update(selected, { ...query, after: cursor, pageIndex: 3 });
  expect(post).toHaveBeenCalledTimes(4);
  expect(screen.getByText('in-34')).toBeInTheDocument();
  const link = screen.getByRole('link', { name: 'out-33' });
  const url = new URL(link.getAttribute('href')!, window.location.origin);
  expect(url.pathname).toBe('/topology');
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    edgeId: 'call-out-33',
    start: '1000',
    end: '5000',
    after: cursor,
    pageIndex: '3',
    pageSize: '25',
    timeZone: query.timeZone,
    hideInternal: 'false'
  });
});

it('keeps a valid page on refresh, clamps after shrink and resets on selection or scope changes', () => {
  const view = renderCalls(selectedNode(65));
  fireEvent.click(screen.getByTitle('3'));
  const refreshed = selectedNode(65);
  refreshed.downstream.reverse();
  view.update(refreshed);
  expect(screen.getAllByRole('link').map(a => a.textContent)).toEqual(['out-1']);
  expect(post.mock.calls.at(-1)![1].calls.map(call => call.target.name)).toEqual(['out-1']);
  view.update(selectedNode(34));
  expect(screen.getAllByRole('link').map(a => a.textContent)).toEqual(['out-33', 'out-34']);
  view.update(selectedNode(65));
  expect(screen.getByText('out-33')).toBeInTheDocument();
  expect(screen.queryByText('out-65')).toBeNull();
  const another = selectedNode(65, { name: 'orders' });
  view.update(another);
  expect(screen.getByText('out-1')).toBeInTheDocument();
  fireEvent.click(screen.getByTitle('2'));
  view.update(another, { ...query, window: { from: 6000, to: 7000 } });
  expect(post.mock.calls.at(-1)![1]).toMatchObject({ start: 6000, end: 7000 });
  expect(screen.getByText('out-1')).toBeInTheDocument();
  fireEvent.click(screen.getByTitle('2'));
  view.update(another, { ...query, window: { from: 6000, to: 7000 }, after: cursor });
  expect(screen.getByText('out-1')).toBeInTheDocument();
  view.update(selectedNode(1));
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('does not pull calls forward from later pages when the visible relationships have no trends', () => {
  const selected = selectedNode(33);
  for (const row of selected.downstream.slice(0, 32)) row.edge.relationSource = 'manual';
  renderCalls(selected);
  expect(post).not.toHaveBeenCalled();
  expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'false');
  expect(screen.getAllByRole('link')).toHaveLength(32);
  fireEvent.click(screen.getByTitle('2'));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0]![1].calls.map(call => call.target.name)).toEqual(['out-33']);
});

it('maps bucket indexes to eligible calls within the visible rows and ignores late previous-page data', async () => {
  let finish!: (result: unknown) => void;
  const pending = new Promise(resolve => {
    finish = resolve;
  });
  post.mockReturnValueOnce(pending);
  post.mockResolvedValueOnce([{ row: 0, start: 1000, requests: 7, errors: 0 }]);
  const selected = selectedNode(34);
  selected.downstream[32]!.edge.relationSource = 'manual';
  renderCalls(selected);
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByTitle('2'));
  expect(post.mock.calls[1]![1].calls.map(call => call.target.name)).toEqual(['out-34']);
  const row = screen.getByText('out-34').closest('tr')!;
  await waitFor(() => expect(within(row).getAllByRole('img')).toHaveLength(2));
  await act(async () => {
    finish([{ row: 0, start: 1000, requests: 99, errors: 1 }]);
    await pending;
  });
  expect(row.querySelector('title')).toHaveTextContent('· 7');
  expect(within(screen.getByText('out-33').closest('tr')!).queryAllByRole('img')).toHaveLength(0);
});

it.each([
  [403, 'permission'],
  [503, 'unavailable']
] as const)('preserves the %i trend failure and leaves one-page dependencies unpaged', async (status, kind) => {
  post.mockRejectedValueOnce(new ApiMessageError('Error', { status }));
  renderCalls(selectedNode(32));
  expect(await screen.findByRole('status')).toHaveTextContent(i18n.t('topology.evidence.' + kind));
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.getByText('out-32')).toBeInTheDocument();
  expect(screen.queryAllByLabelText(i18n.t('serviceMap.noSamples'))).toHaveLength(0);
  expect(post).toHaveBeenCalledTimes(1);
});

function renderCalls(initial: ReturnType<typeof selectedNode>, initialQuery = query) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  function table(selected: ReturnType<typeof selectedNode>, scope: TopologyQuery) {
    return (
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <ObservedCalls selected={selected} query={scope} />
        </QueryClientProvider>
      </I18nextProvider>
    );
  }
  const { rerender } = render(table(initial, initialQuery));
  return { update: (node: ReturnType<typeof selectedNode>, scope = query) => rerender(table(node, scope)) };
}

type SelectionOptions = { incoming?: number; partial?: boolean; name?: string; search?: string };

function selectedNode(out: number, options: SelectionOptions = {}) {
  const { incoming = 0, partial = false, name = 'checkout', search } = options;
  const fixture = externalPresentation().graph;
  const node = { ...fixture.nodes[0]!, id: name, entityName: name, entityId: null };
  const template = fixture.edges[0]!;
  const neighbors = Array.from({ length: out + incoming }, (_, i) => {
    const id = i < out ? 'out-' + (i + 1) : 'in-' + (i - out + 1);
    return { ...node, id, entityName: id, focus: false };
  });
  const edges = neighbors.map((other, i) => ({
    ...template,
    id: 'call-' + other.id,
    sourceNodeId: i < out ? node.id : other.id,
    targetNodeId: i < out ? other.id : node.id,
    sourceEntityId: null,
    targetRef: null,
    relationType: 'trace-call',
    relationSource: serviceCallSource
  }));
  const graph: TopologyGraph = {
    apiBacked: true,
    depth: 1,
    sourceKinds: [serviceCallSource],
    focusEntityId: null,
    nodes: [node, ...neighbors],
    edges,
    impactTimeline: [],
    edgePage: { pageIndex: 0, pageSize: 0, totalElements: edges.length, hasNext: false },
    nextCursor: partial ? cursor : undefined,
    partial,
    partialReasons: partial ? ['relation_batch'] : []
  };
  const view = buildTopologyPresentation(visibleServiceCalls(graph, { ...query, ...(search && { search }) }));
  const selected = resolveTopologyInspectorSelection({ kind: 'node', nodeId: name }, view);
  if (selected?.kind !== 'node') throw new Error('Expected a selected service');
  return selected;
}
