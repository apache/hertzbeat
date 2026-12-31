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

import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { GlobalTimeProvider, RouteTimeProvider } from '@/shared/time';
import { SessionContext } from '@/core/auth/session-context';
import { parseHertzBeatDashboardDocument } from '@/platform/perses';
import fixture from '@/platform/perses/model/fixtures/supported-dashboard.json';
import { useSignalDashboardController } from './use-signal-dashboard-controller';
import { DashboardPanelRuntime } from '../runtime/dashboard-panel-runtime';
const api = vi.hoisted(() => ({
  loadSignalDashboards: vi.fn(),
  saveSignalDashboard: vi.fn(),
  deleteSignalDashboard: vi.fn()
}));
const request = vi.hoisted(() => vi.fn());
vi.mock('../api/signal-dashboard-api', () => api);
vi.mock('@/platform/perses', async original => ({
  ...(await original<typeof import('@/platform/perses')>()),
  queryHertzBeatData: request
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const messages = {
  loading: 'Loading',
  inactive: 'Inactive',
  empty: 'Empty',
  truncated: 'Truncated',
  truncationUnknown: 'Unknown',
  runtimeError: 'Failed',
  failures: {
    'perses.query.invalid': 'Invalid',
    'perses.query.permission': 'Permission',
    'perses.query.overloaded': 'Overloaded',
    'perses.query.unavailable': 'Unavailable',
    'perses.query.contract': 'Contract'
  }
};
const routers: ReturnType<typeof createMemoryRouter>[] = [];
afterEach(() => {
  cleanup();
  routers.splice(0).forEach(router => router.dispose());
});
async function mount(search: string, refreshInterval: '0s' | '30s' = '0s') {
  request.mockClear();
  const document = parseHertzBeatDashboardDocument(fixture);
  document.spec.refreshInterval = refreshInterval;
  api.loadSignalDashboards.mockResolvedValue([
    {
      dashboardKey: document.metadata.name,
      title: document.spec.display.name,
      document,
      version: 'hertzbeat-perses-v1',
      revision: 0
    }
  ]);
  request.mockResolvedValue({ state: 'empty', truncated: false });
  let current!: ReturnType<typeof useSignalDashboardController>;
  function Harness() {
    current = useSignalDashboardController();
    const { state } = current;
    return state.preview && state.timeWindow ? (
      <DashboardPanelRuntime
        panelId="jvm"
        panel={state.preview.spec.panels.jvm!}
        variables={state.preview.spec.variables}
        variableValues={state.variables}
        timeWindow={state.timeWindow}
        refreshRevision={state.refreshRevision}
        enabled
        messages={messages}
      />
    ) : null;
  }
  const router = createMemoryRouter(
    [
      {
        path: '/observability/dashboards',
        element: (
          <SessionContext.Provider
            value={{
              session: {
                authenticated: true,
                username: 'Operator',
                workspaceId: 'default',
                expiresAt: null,
                roles: ['ADMIN']
              },
              loading: false,
              retry: () => undefined
            }}
          >
            <QueryClientProvider client={new QueryClient()}>
              <GlobalTimeProvider>
                <RouteTimeProvider policy="route_owned" canonicalizeInvalidExact={false}>
                  <Harness />
                </RouteTimeProvider>
              </GlobalTimeProvider>
            </QueryClientProvider>
          </SessionContext.Provider>
        )
      }
    ],
    {
      initialEntries: ['/observability/dashboards?dashboard=' + document.metadata.name + search]
    }
  );
  routers.push(router);
  render(<RouterProvider router={router} />);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  return { router, read: () => current };
}
const exact = '&start=1780000000000&end=1780000060000&timeZone=UTC';
it('rejects invalid staged variables before refreshing the old scope', async () => {
  const { read } = await mount(exact);
  const current = read();
  act(() => current.actions.controls({ ...current.state.controls, variables: { serviceName: ' checkout' } }));
  await act(async () => {
    read().actions.query();
    await Promise.resolve();
  });
  expect(read().state.error).toBe('invalidDocument');
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([exact, '&duration=30m&timeZone=UTC'])('applies one view preset atomically from %s', async search => {
  const { read, router } = await mount(search + '&varServiceName=cart');
  act(() => read().actions.controls({ duration: '30m', variables: { serviceName: 'draft' } }));
  await act(async () => {
    read().actions.controls({ ...read().state.controls, duration: '15m', presetSelected: true });
    await Promise.resolve();
  });
  const params = new URLSearchParams(router.state.location.search);
  expect(params.get('duration')).toBe('15m');
  expect(params.has('start')).toBe(false);
  expect(params.has('end')).toBe(false);
  expect(params.get('varServiceName')).toBe('cart');
  expect(params.get('timeZone')).toBe('UTC');
  expect(read().state.controls.variables.serviceName).toBe('draft');
  expect(read().state.controls.presetSelected).toBeFalsy();
  const window = read().state.timeWindow!;
  expect(window.to - window.from).toBe(900000);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1]![0].timeWindow).toEqual(window);
  await act(() => router.navigate(-1));
  expect(read().state.timeWindow!.to - read().state.timeWindow!.from).toBe(search === exact ? 60000 : 1800000);
  expect(request).toHaveBeenCalledTimes(3);
});

it('initializes a rolling dashboard with its refresh cadence before the first request', async () => {
  const { read } = await mount('&duration=30m', '30s');
  expect(read().state.validView).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
});

it('keeps edited time staged until Query and clears a discarded preset on Cancel', async () => {
  const { read } = await mount('&duration=30m');
  act(() => read().actions.begin('edit'));
  const initial = read().state.timeWindow;
  const select = () => act(() => read().actions.controls({ duration: '15m', variables: {}, presetSelected: true }));
  select();
  expect(read().state.timeWindow).toEqual(initial);
  expect(request).toHaveBeenCalledTimes(1);
  act(() => read().actions.cancel());
  expect(read().state.controls.duration).toBe('30m');
  expect(request).toHaveBeenCalledTimes(1);
  act(() => read().actions.begin('edit'));
  select();
  await act(async () => {
    read().actions.query();
    await Promise.resolve();
  });
  expect(read().state.timeWindow!.to - read().state.timeWindow!.from).toBe(900000);
  expect(request).toHaveBeenCalledTimes(2);
});
