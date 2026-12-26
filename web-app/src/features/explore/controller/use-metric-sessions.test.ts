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

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { buildExplorePath } from '../model/explore-model';
import type { MetricExploreQuery } from '../model/explore-query';
import { useMetricSessions } from './use-metric-sessions';

const original: MetricExploreQuery = {
  signal: 'metrics',
  timeRange: 'last-30m',
  query: 'queue_depth',
  serviceName: 'checkout'
};
const zoomed: MetricExploreQuery = {
  ...original,
  timeRange: 'last-15m',
  start: 1_000,
  end: 2_000,
  timeZone: 'UTC',
  metricView: JSON.stringify({ mode: 'chart', hidden: [], chart: { display: 'bar' } })
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('reopens the last time and chart for a pinned query while keeping other service scopes separate', () => {
  const initialProps: { query: MetricExploreQuery; title?: string } = { query: original, title: 'Checkout queue' };
  const view = renderHook(({ query, title }) => useMetricSessions('team', query, true, title), { initialProps });
  const first = view.result.current.entries[0]!;
  act(() => view.result.current.togglePin(first.id));
  view.rerender({ query: zoomed });
  expect(view.result.current.entries).toMatchObject([
    { path: buildExplorePath(zoomed), pinned: true, label: 'Checkout queue' }
  ]);
  const refreshed = { ...original, autoRefreshMs: 30_000 as const };
  view.rerender({ query: refreshed });
  expect(view.result.current.entries).toMatchObject([
    { path: buildExplorePath(refreshed), pinned: true, label: 'Checkout queue' }
  ]);
  view.rerender({ query: { ...zoomed, serviceName: 'billing' } });
  expect(view.result.current.entries).toHaveLength(2);
  expect(view.result.current.entries[1]).toMatchObject({ pinned: true, label: 'Checkout queue' });
});

it('rejects malformed history, retaining the latest query and pin for repeated session IDs', () => {
  localStorage.setItem(
    'hertzbeat.explore.metric-sessions.v1.team',
    JSON.stringify([
      { query: original, pinned: true },
      { id: '  ', query: original, pinned: true },
      { id: 'invalid', query: original, pinned: 'yes' },
      { id: 'same', query: zoomed, pinned: false },
      { id: 'same', query: original, pinned: true }
    ])
  );
  const view = renderHook(() => useMetricSessions('team', original, false));
  expect(view.result.current.entries).toMatchObject([
    { id: 'same', path: buildExplorePath(zoomed), pinned: true, label: 'queue_depth · checkout' }
  ]);
});

it('preserves a pinned raw visit when an ordinary link opens a different rollup of the same series', () => {
  const raw = { ...original, step: '60' };
  const row = { refId: 'a', metric: raw.query, step: raw.step };
  const plan = (modifiers: object) => JSON.stringify({ version: 1, queries: [{ ...row, ...modifiers }], formulas: [] });
  const fixed = {
    ...raw,
    metricPlan: plan({ rollupPlan: { mode: 'fixed', aggregation: 'sum', intervalSeconds: 60 } })
  };
  const moving = {
    ...raw,
    metricPlan: plan({ rollupPlan: { mode: 'moving', aggregation: 'avg', intervalSeconds: 120 } })
  };
  const view = renderHook(({ query }: { query: MetricExploreQuery }) => useMetricSessions('team', query, true), {
    initialProps: { query: raw }
  });
  const id = view.result.current.entries[0]!.id;
  act(() => view.result.current.togglePin(id));
  view.rerender({ query: { ...raw, metricPlan: plan({ alias: '', timeShiftSeconds: 0, metricFilter: '' }) } });
  expect(view.result.current.entries).toHaveLength(1);
  view.rerender({ query: fixed });
  view.rerender({ query: moving });
  view.unmount();
  const reopened = renderHook(() => useMetricSessions('team', raw, true));
  expect(reopened.result.current.entries).toMatchObject([
    { id, pinned: true, path: buildExplorePath(raw) },
    { pinned: false, path: buildExplorePath(moving) },
    { pinned: false, path: buildExplorePath(fixed) }
  ]);
});

it('keeps a personal session name across reopen, searches by its metric, and records confirmed visits only', () => {
  const time = vi.spyOn(Date, 'now').mockReturnValue(1_750_000_000_000);
  const view = renderHook(({ ready }) => useMetricSessions('team', original, ready, 'Shared view'), {
    initialProps: { ready: false }
  });
  expect(view.result.current.entries).toEqual([]);
  view.rerender({ ready: true });
  const first = view.result.current.entries[0]!;
  act(() => view.result.current.rename(first.id, '  Checkout latency  '));
  expect(view.result.current.entries[0]).toMatchObject({
    label: 'Checkout latency',
    queryLabel: 'queue_depth · checkout',
    lastUsed: time()
  });
  time.mockReturnValue(1_750_000_060_000);
  view.rerender({ ready: false });
  view.rerender({ ready: true });
  expect(view.result.current.entries[0]?.lastUsed).toBe(1_750_000_000_000);
  view.unmount();
  const reopened = renderHook(() => useMetricSessions('team', zoomed, true, 'Shared view'));
  expect(reopened.result.current.entries[0]).toMatchObject({ label: 'Checkout latency', lastUsed: time() });
  act(() => reopened.result.current.rename(reopened.result.current.entries[0]!.id, ''));
  expect(reopened.result.current.entries[0]?.label).toBe('Shared view');
  const other = renderHook(() => useMetricSessions('another-team', original, false));
  expect(other.result.current.entries).toEqual([]);
});

it('keeps a simple metric link and its equivalent single-row editor visit in the same pinned session', () => {
  const row = {
    refId: 'a',
    metric: 'queue_depth',
    metricFilter: '',
    groupBy: 'region',
    aggregation: 'avg',
    step: '60'
  };
  const direct: MetricExploreQuery = { ...original, groupBy: 'region', aggregation: 'avg', step: '60' };
  const edited = { ...direct, metricPlan: JSON.stringify({ version: 1, queries: [row], formulas: [] }) };
  const view = renderHook(({ query }) => useMetricSessions('team', query, true), {
    initialProps: { query: direct }
  });
  const first = view.result.current.entries[0]!;
  act(() => view.result.current.togglePin(first.id));
  act(() => view.result.current.rename(first.id, 'Regional queue'));
  view.rerender({ query: edited });
  expect(view.result.current.entries).toMatchObject([
    { path: buildExplorePath(edited), pinned: true, label: 'Regional queue' }
  ]);
  const filtered = { ...row, metricFilter: 'region="west"' };
  view.rerender({
    query: {
      ...edited,
      metricFilter: filtered.metricFilter,
      metricPlan: JSON.stringify({ version: 1, queries: [filtered], formulas: [] })
    }
  });
  expect(view.result.current.entries).toHaveLength(2);
  expect(view.result.current.entries[0]?.queryLabel).toContain(filtered.metricFilter);
  expect(view.result.current.entries[0]?.pinned).toBe(false);
});

it('reopens plan-only dashboard sessions with their formula and independent source scopes', () => {
  const plan = {
    version: 1,
    queries: [
      { refId: 'a', metric: 'queue_depth', metricFilter: 'region="west"' },
      { refId: 'b', metric: 'requests', metricFilter: 'region="east"' }
    ],
    formulas: [{ id: 'f1', expression: 'a / b' }]
  };
  const query: MetricExploreQuery = { signal: 'metrics', timeRange: 'last-30m', metricPlan: JSON.stringify(plan) };
  const view = renderHook(() => useMetricSessions('team', query, true));
  const row = view.result.current.entries[0];
  expect(row?.path).toBe(buildExplorePath(query));
  for (const term of ['queue_depth', 'requests', 'west', 'east', 'a / b']) expect(row?.queryLabel).toContain(term);
  view.unmount();
  const reopened = renderHook(() => useMetricSessions('team', original, false));
  expect(reopened.result.current.entries[0]).toMatchObject({ path: row!.path, queryLabel: row!.queryLabel });
});

it('edits two sessions independently when they start with the same query and shares the observed interval', () => {
  const window = { from: 1000, to: 2000 };
  const initialProps: { query: MetricExploreQuery; activeId?: string } = { query: original };
  const view = renderHook(
    ({ query, activeId }) => useMetricSessions('team', query, true, undefined, { activeId, window }),
    { initialProps }
  );
  const first = view.result.current.entries[0]!;
  act(() => view.result.current.rename(first.id, 'Private original'));
  act(() => {
    view.result.current.duplicate(first.id, 'Private copy');
  });
  const copy = view.result.current.entries[0]!;
  expect(copy.id).not.toBe(first.id);
  expect(copy.path).toBe(first.path);
  view.rerender({ query: { ...original, serviceName: 'billing' }, activeId: copy.id });
  expect(view.result.current.entries).toHaveLength(2);
  expect(view.result.current.entries[1]).toMatchObject({ id: first.id, label: 'Private original', path: first.path });
  const edited = view.result.current.entries[0]!;
  expect(edited).toMatchObject({ id: copy.id, label: 'Private copy' });
  const share = new URL(edited.sharePath!, 'https://example.test');
  expect(share.searchParams.get('serviceName')).toBe('billing');
  expect(share.searchParams.get('start')).toBe('1000');
  expect(share.searchParams.get('end')).toBe('2000');
  expect(share.href).not.toContain('Private');
  expect(share.href).not.toContain(copy.id);
  view.unmount();
  const reopened = renderHook(() => useMetricSessions('team', original, true, undefined, { activeId: first.id }));
  expect(reopened.result.current.entries).toHaveLength(2);
  expect(reopened.result.current.current).toBe(first.id);
  act(() => {
    reopened.result.current.remove(copy.id);
  });
  expect(reopened.result.current.entries.map(entry => entry.id)).toEqual([first.id]);
  reopened.unmount();
  const removed = renderHook(() => useMetricSessions('team', original, true, undefined, { activeId: copy.id }));
  expect(removed.result.current.entries.map(entry => entry.id)).toEqual([first.id]);
});

it('keeps a copied window intact when an ordinary link revisits the original question', () => {
  const view = renderHook(({ query }) => useMetricSessions('team', query, true), { initialProps: { query: original } });
  const first = view.result.current.entries[0]!;
  act(() => {
    view.result.current.duplicate(first.id, 'Checkout copy');
  });
  const copy = view.result.current.entries[0]!;
  view.rerender({ query: zoomed });
  expect(view.result.current.entries).toMatchObject([
    { id: first.id, path: buildExplorePath(zoomed) },
    { id: copy.id, path: buildExplorePath(original), label: 'Checkout copy' }
  ]);
});

it('starts a separate investigation from a blank session and records only a completed query', () => {
  const activeId = 'another-investigation';
  const blank: MetricExploreQuery = { signal: 'metrics', timeRange: 'last-30m' };
  const starts: { query: MetricExploreQuery; ready: boolean; activeId?: string } = { query: original, ready: true };
  const view = renderHook(
    ({ query, ready, activeId }) => useMetricSessions('team', query, ready, undefined, { activeId }),
    { initialProps: starts }
  );
  const previous = view.result.current.entries[0]!;
  view.rerender({ query: blank, ready: false, activeId });
  view.rerender({ query: original, ready: false, activeId });
  expect(view.result.current.entries).toEqual([previous]);
  view.rerender({ query: original, ready: true, activeId });
  expect(view.result.current.entries).toMatchObject([{ id: activeId, path: previous.path }, previous]);
});

it('keeps the source and its pinned neighbors when the complete history has no room for a copy', () => {
  const stored = Array.from({ length: 40 }, (_, index) => ({
    id: String(index),
    pinned: index !== 0,
    query: { ...original, serviceName: 'service-' + index }
  }));
  localStorage.setItem('hertzbeat.explore.metric-sessions.v1.team', JSON.stringify(stored));
  const view = renderHook(() => useMetricSessions('team', original, false));
  act(() => {
    expect(view.result.current.duplicate('0', 'A copy')).toBe('full');
  });
  expect(view.result.current.entries.map(entry => entry.id)).toEqual(stored.map(entry => entry.id));
});

it('ignores unowned and failed queries, then isolates histories by workspace and user', () => {
  const first = JSON.stringify(['alpha', 'operator']);
  const second = JSON.stringify(['beta', 'operator']);
  const third = JSON.stringify(['alpha', 'reader']);
  const anonymous = renderHook(() => useMetricSessions('', original, true));
  expect(anonymous.result.current.entries).toEqual([]);
  expect(localStorage.length).toBe(0);
  const failed = renderHook(() => useMetricSessions(first, original, false));
  expect(failed.result.current.entries).toEqual([]);
  failed.unmount();
  const saved = renderHook(() => useMetricSessions(first, original, true));
  act(() => saved.result.current.rename(saved.result.current.entries[0]!.id, 'private name'));
  saved.unmount();
  for (const owner of [second, third]) {
    const fresh = renderHook(() => useMetricSessions(owner, original, false));
    expect(fresh.result.current.entries).toEqual([]);
    fresh.unmount();
  }
  const reopened = renderHook(() => useMetricSessions(first, original, false));
  expect(reopened.result.current.entries).toMatchObject([{ label: 'private name' }]);
});

it('synchronizes removals without recreating a deleted session on a late response', () => {
  const visit = renderHook(() => useMetricSessions('team', original, true));
  const activeId = visit.result.current.entries[0]!.id;
  visit.unmount();
  const view = renderHook(({ ready }) => useMetricSessions('team', original, ready, undefined, { activeId }), {
    initialProps: { ready: false }
  });
  expect(view.result.current.entries).toHaveLength(1);
  const key = 'hertzbeat.explore.metric-sessions.v1.team';
  act(() => {
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }));
  });
  expect(view.result.current.entries).toHaveLength(0);
  view.rerender({ ready: true });
  expect(view.result.current.entries).toHaveLength(0);
  expect(localStorage.getItem(key)).toBeNull();
});

it('keeps edits in memory when storage is full, and persists them when writes resume', () => {
  const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  const view = renderHook(() => useMetricSessions('team', original, true));
  const id = view.result.current.entries[0]!.id;
  act(() => view.result.current.rename(id, 'offline'));
  blocked.mockRestore();
  act(() => view.result.current.togglePin(id));
  view.unmount();
  const reopened = renderHook(() => useMetricSessions('team', original, false));
  expect(reopened.result.current.entries).toMatchObject([{ id, pinned: true, label: 'offline' }]);
});
