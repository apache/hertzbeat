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
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  monitors: vi.fn<
    (query: { status: string; pageSize: number }) => Promise<{
      totalElements: number;
      content: Array<{ id: number; name: string; app: string }>;
    }>
  >()
}));
vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({ session: { workspaceId: 'default', username: 'operator' } })
}));
vi.mock('@/features/monitor', async original => ({
  ...(await original<typeof import('@/features/monitor')>()),
  loadMonitors: calls.monitors
}));
vi.mock('@/features/alert', async original => ({
  ...(await original<typeof import('@/features/alert')>()),
  loadAlertGroups: () => Promise.resolve({ content: [], totalElements: 0 })
}));
vi.mock('@/features/explore', async original => ({
  ...(await original<typeof import('@/features/explore')>()),
  loadSavedQueries: () => Promise.resolve([]),
  useSavedViewDirectoryPreferences: () => ({
    preferences: { favoriteKeys: [], recentKeys: [] },
    recordOpen: vi.fn()
  })
}));

import { useDashboardOverview } from './use-dashboard-overview';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderOverview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return renderHook(() => useDashboardOverview(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  });
}

it('reuses the workspace-scoped update-sorted page, preserving counts without a second recent request', async () => {
  const content = Array.from({ length: 10 }, (_, id) => ({ id, name: 'checkout-' + id, app: 'http' }));
  calls.monitors.mockImplementation(({ status }) =>
    Promise.resolve(status === '9' ? { totalElements: 138, content } : { totalElements: 0, content: [] })
  );
  const view = renderOverview();
  expect(view.result.current.recentMonitors).toBe('loading');
  await waitFor(() => expect(view.result.current.monitorState).toBe('ready'));
  expect(view.result.current.distribution?.total).toBe(138);
  expect(view.result.current.recentMonitors).toEqual(content.slice(0, 5));
  expect(calls.monitors).toHaveBeenCalledTimes(4);
  expect(calls.monitors).toHaveBeenCalledWith(
    expect.objectContaining({
      status: '9',
      sort: 'gmtUpdate',
      order: 'desc',
      pageIndex: 0,
      pageSize: 10
    }),
    expect.any(AbortSignal)
  );
});

it('keeps an empty page distinct from denied or stale rows after refresh', async () => {
  const empty = { totalElements: 0, content: [] };
  calls.monitors.mockResolvedValue(empty);
  const view = renderOverview();
  await waitFor(() => expect(view.result.current.recentMonitors).toEqual([]));
  const row = { id: 9, name: 'private', app: 'http' };
  calls.monitors.mockImplementation(({ status }) =>
    Promise.resolve(status === '9' ? { totalElements: 1, content: [row] } : empty)
  );
  await view.result.current.refresh();
  await waitFor(() => expect(view.result.current.recentMonitors).toEqual([row]));
  calls.monitors.mockRejectedValue(new Error('denied'));
  await view.result.current.refresh();
  await waitFor(() => expect(view.result.current.recentMonitors).toBe('error'));
  expect(view.result.current.monitorState).toBe('error');
  expect(view.result.current.distribution).toBeNull();
  expect(view.result.current.downMonitors).toEqual([]);
});
