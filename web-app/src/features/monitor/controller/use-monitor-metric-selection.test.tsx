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
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { ActiveLocationKey } from '@/shared/navigation/active-location-key';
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
