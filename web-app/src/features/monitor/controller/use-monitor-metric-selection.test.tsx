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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { ActiveLocationKey, activeLocationKey } from '@/shared/navigation/active-location-key';
import { useMonitorMetricSelection } from './use-monitor-metric-selection';

const loadCatalog = vi.hoisted(() => vi.fn());
vi.mock('../api/monitor-api', () => ({ loadMonitorMetricCatalog: loadCatalog }));
afterEach(cleanup);

it('does not replace the resource binding URL when the prior monitor catalog resolves after Back', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let resolve!: (result: unknown) => void;
  const pending = new Promise<unknown>(done => {
    resolve = done;
  });
  loadCatalog.mockReturnValue(pending);
  const monitor = { id: 7, name: 'checkout', app: 'website', instance: 'example', status: 1 };
  const entry = { pathname: '/monitors/7', key: 'monitor' };
  let active = entry.key;
  const { result } = renderHook(
    () => ({
      selection: useMonitorMetricSelection(monitor, []),
      location: useLocation()
    }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <ActiveLocationKey.Provider value={() => active}>
            <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>
          </ActiveLocationKey.Provider>
        </QueryClientProvider>
      )
    }
  );
  await waitFor(() => expect(loadCatalog).toHaveBeenCalled());
  // The router has committed Back, but this page is still visible while the destination renders.
  active = 'entity-monitors';
  await act(async () => {
    resolve({
      metrics: [{ name: 'summary', visible: true, fields: [{ type: 0, field: 'value', unit: 'ms', label: false }] }]
    });
    await pending;
  });
  await waitFor(() => expect(result.current.selection.catalog.kind).toBe('ready'));
  expect(result.current.location.key).toBe('monitor');
  expect(result.current.location.search).toBe('');
});

function MonitorView() {
  const { catalog } = useMonitorMetricSelection(
    { id: 7, name: 'website', app: 'website', instance: 'example.test', status: 1 },
    []
  );
  return <output>{catalog.kind}</output>;
}

it('preserves the previous route when the metric catalog arrives during Back navigation', async () => {
  let finishCatalog!: () => void;
  let finishReturn!: () => void;
  const catalog = new Promise<void>(resolve => {
    finishCatalog = resolve;
  });
  const destination = new Promise<null>(resolve => {
    finishReturn = () => resolve(null);
  });
  loadCatalog.mockImplementationOnce(async () => {
    await catalog;
    return { metrics: [] };
  });
  const original = '/topology?nodeId=7&environment=payments';
  const router = createMemoryRouter(
    [
      { path: '/monitors/7', element: <MonitorView /> },
      { path: '/topology', loader: () => destination, element: <output>topology</output> }
    ],
    { initialEntries: [original, '/monitors/7'] }
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    render(
      <QueryClientProvider client={client}>
        <ActiveLocationKey.Provider value={() => activeLocationKey(router)}>
          <RouterProvider router={router} />
        </ActiveLocationKey.Provider>
      </QueryClientProvider>
    );
    await screen.findByText('loading');
    act(() => {
      void router.navigate(-1);
    });
    await waitFor(() => expect(router.state.navigation.location?.pathname).toBe('/topology'));
    act(() => finishCatalog());
    await screen.findByText('empty');
    finishReturn();
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe(original));
  } finally {
    finishReturn();
    router.dispose();
    client.clear();
  }
});
