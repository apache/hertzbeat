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

import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { GlobalTimeProvider, RouteTimeProvider } from '@/shared/time';
import { parseServicesQuery } from '@/shared/navigation/services-path';
import { parseExploreQuery } from '../../explore/model/explore-url-model';
import { exploreHandoffState } from '../../explore/model/explore-query';
import { buildSignalApiPath } from '../../explore/api/explore-api';
import { loadEntityRedSignal } from '@/features/entity/queries';
import { loadServiceDetail, loadServices } from '../api/services-api';
import { ServicesPage } from '../pages/services-page';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../api/services-api', () => ({
  loadServices: vi.fn().mockResolvedValue({ content: [], totalElements: 0, totalPages: 0, number: 0, size: 10 }),
  loadServiceDetail: vi.fn().mockResolvedValue({
    entity: { id: 7, type: 'service', name: 'checkout' },
    identities: [],
    relations: [],
    monitorPreview: { items: [], total: 0, complete: true }
  }),
  loadServiceOperations: vi
    .fn()
    .mockResolvedValue([
      { value: 'GET /failure', traceCount: 12, errorTraceCount: 12, latencyAvgMs: null, latencyP95Ms: null }
    ]),
  loadServiceTraceFreshness: vi.fn().mockResolvedValue(null)
}));
vi.mock('@/features/entity/queries', async original => ({
  ...(await original<typeof import('@/features/entity/queries')>()),
  loadEntityRedSignal: vi.fn().mockRejectedValue(new Error('unavailable'))
}));
afterEach(cleanup);

it('restores the chosen service when a quick return from Explore remounts the directory', async () => {
  function RemountOnNavigation() {
    const location = useLocation();
    return (
      <RouteTimeProvider policy="route_owned" canonicalizeInvalidExact={false}>
        <ServicesPage key={location.key} />
      </RouteTimeProvider>
    );
  }
  vi.mocked(loadServices).mockResolvedValueOnce({
    content: [7, 8].map(id => ({
      id,
      type: 'service',
      name: id === 7 ? 'checkout' : 'inventory',
      identityCount: 1,
      monitorCount: 0,
      relationCount: 0,
      activeAlertCount: 0
    })),
    totalElements: 2,
    totalPages: 1,
    number: 0,
    size: 10
  });
  const router = createMemoryRouter([{ path: '/observability/services', element: <RemountOnNavigation /> }], {
    initialEntries: [
      '/observability/services?entityId=8&view=registered&start=1750000000000&end=1750000060000&timeZone=UTC'
    ]
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GlobalTimeProvider>
        <RouterProvider router={router} />
      </GlobalTimeProvider>
    </QueryClientProvider>
  );
  const back = await screen.findByRole('button', { name: 'services.backDirectory' });
  back.focus();
  fireEvent.click(back);
  expect(await screen.findByRole('button', { name: 'inventory' })).toHaveFocus();
  expect(router.state.location.search).not.toContain('entityId');
  router.dispose();
});

it('returns a directly entered service detail to its filtered directory without carrying signal identity', async () => {
  const router = createMemoryRouter(
    [
      {
        path: '/observability/services',
        element: (
          <RouteTimeProvider policy="route_owned" canonicalizeInvalidExact={false}>
            <ServicesPage />
          </RouteTimeProvider>
        )
      }
    ],
    {
      initialEntries: [
        '/observability/services?entityId=7&serviceName=checkout&serviceNamespace=commerce&environment=prod&operation=GET%20%2Ffailure&errorsOnly=true&search=check&environmentFilter=prod&pageIndex=2&start=1750000000000&end=1750000060000&timeZone=UTC'
      ]
    }
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GlobalTimeProvider>
        <RouterProvider router={router} />
      </GlobalTimeProvider>
    </QueryClientProvider>
  );
  expect(screen.queryByRole('region', { name: 'services.directory' })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'services.backDirectory' }));
  await waitFor(() => expect(screen.getByRole('region', { name: 'services.directory' })).toBeInTheDocument());
  expect(parseServicesQuery(new URLSearchParams(router.state.location.search))).toEqual({
    search: 'check',
    environmentFilter: 'prod',
    pageIndex: 2,
    start: 1750000000000,
    end: 1750000060000,
    timeZone: 'UTC'
  });
  expect(screen.queryByRole('region', { name: 'services.overview' })).not.toBeInTheDocument();
  router.dispose();
});

it('navigates once from the operation button to a lazy Explore route and restores its service context', async () => {
  let completeExplore: () => void = () => {};
  const exploreReady = new Promise<void>(resolve => {
    completeExplore = resolve;
  });
  const initial =
    '/observability/services?entityId=7&serviceName=checkout&serviceNamespace=commerce&environment=prod&search=check&environmentFilter=prod&start=1750000000000&end=1750000060000&timeZone=UTC';
  const router = createMemoryRouter(
    [
      {
        path: '/observability/services',
        element: (
          <RouteTimeProvider policy="route_owned" canonicalizeInvalidExact={false}>
            <ServicesPage />
          </RouteTimeProvider>
        )
      },
      {
        path: '/explore',
        lazy: async () => {
          await exploreReady;
          return { Component: ExploreDestination };
        }
      }
    ],
    { initialEntries: [initial] }
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GlobalTimeProvider>
        <RouterProvider router={router} />
      </GlobalTimeProvider>
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByRole('button', { name: 'services.errorAction' }));
  await waitFor(() => expect(router.state.navigation.location?.pathname).toBe('/explore'));
  // Loading the lazy destination must not commit a second navigation back into the source page.
  expect(router.state.location.pathname + router.state.location.search).toBe(initial);
  act(() => completeExplore());
  await waitFor(() => expect(router.state.location.pathname).toBe('/explore'));
  const query = parseExploreQuery(new URLSearchParams(router.state.location.search));
  expect(exploreHandoffState(query)).toBe('scoped');
  expect(Object.fromEntries(new URL(buildSignalApiPath(query), 'https://hertzbeat.local').searchParams)).toMatchObject({
    operationName: 'GET /failure',
    errorOnly: 'true',
    spanScope: 'root',
    entityId: '7',
    serviceName: 'checkout',
    serviceNamespace: 'commerce',
    environment: 'prod',
    start: '1750000000000',
    end: '1750000060000'
  });
  fireEvent.click(screen.getByRole('button', { name: 'Back to services' }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/observability/services'));
  expect(parseServicesQuery(new URLSearchParams(router.state.location.search))).toMatchObject({
    entityId: '7',
    operation: 'GET /failure',
    errorsOnly: true,
    search: 'check',
    environmentFilter: 'prod',
    start: 1750000000000,
    end: 1750000060000
  });
  router.dispose();
});

it.each([
  ['metrics', 'openMetrics', 'incomplete'],
  ['logs', 'openLogs', 'complete'],
  ['traces', 'openTraces', 'ambiguous'],
  ['traces', 'errorAction', 'incomplete']
] as const)('keeps the registered %s investigation scoped with %s (%s identity)', async (signal, button, kind) => {
  const identities = [
    { identityType: 'otel_resource', identityKey: 'service.name', identityValue: 'checkout-api' },
    { identityType: 'otel_resource', identityKey: 'service.namespace', identityValue: 'shop' },
    { identityType: 'otel_resource', identityKey: 'deployment.environment.name', identityValue: 'prod' }
  ];
  if (kind === 'incomplete') identities.pop();
  if (kind === 'ambiguous') identities.push({ ...identities[1]!, identityValue: 'other' });
  vi.mocked(loadServiceDetail).mockResolvedValueOnce({
    entity: { id: 7, type: 'service', name: 'catalog-7' },
    identities,
    relations: [],
    monitorPreview: { items: [], total: 0, complete: true }
  });
  let ready = () => {};
  const pending = new Promise<void>(resolve => {
    ready = resolve;
  });
  vi.mocked(loadEntityRedSignal).mockImplementationOnce(async () => {
    await pending;
    return {
      state: 'empty',
      source: 'greptime_flow',
      resolutionSeconds: 60,
      window: { start: 1750000000000, end: 1750000060000 },
      summary: null,
      series: [],
      identity: {
        workspaceId: 'default',
        entityId: '7',
        entityType: 'service',
        serviceName: 'checkout-api',
        serviceNamespace: 'shop',
        deploymentEnvironment: 'prod'
      }
    };
  });
  const router = createMemoryRouter(
    [
      {
        path: '/observability/services',
        element: (
          <RouteTimeProvider policy="route_owned">
            <ServicesPage />
          </RouteTimeProvider>
        )
      },
      { path: '/explore', element: <ExploreDestination /> }
    ],
    {
      initialEntries: [
        '/observability/services?view=registered&search=check&entityId=7&start=1750000000000&end=1750000060000&timeZone=UTC'
      ]
    }
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GlobalTimeProvider>
        <RouterProvider router={router} />
      </GlobalTimeProvider>
    </QueryClientProvider>
  );
  const errors = await screen.findByRole('button', { name: 'services.errorAction' });
  const target = screen.getByRole('button', { name: 'services.' + button });
  if (kind !== 'complete') {
    for (const action of [
      errors,
      screen.getByRole('button', { name: 'GET /failure' }),
      ...['openMetrics', 'openLogs', 'openTraces'].map(name => screen.getByRole('button', { name: 'services.' + name }))
    ]) {
      expect(action).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'common.refresh' })).toBeEnabled();
    act(() => ready());
  }
  await waitFor(() => expect(target).toBeEnabled());
  fireEvent.click(target);
  await waitFor(() => expect(router.state.location.pathname).toBe('/explore'));
  const query = parseExploreQuery(new URLSearchParams(router.state.location.search));
  const expected = {
    entityId: '7',
    serviceName: 'checkout-api',
    serviceNamespace: 'shop',
    environment: 'prod',
    start: 1750000000000,
    end: 1750000060000,
    timeZone: 'UTC'
  };
  expect(query).toMatchObject({ signal, ...expected });
  expect(parseServicesQuery(new URL(query.servicesReturnTo!, 'https://hertzbeat.local').searchParams)).toMatchObject({
    ...expected,
    view: 'registered',
    search: 'check'
  });
  if (button === 'errorAction') expect(query).toMatchObject({ errorOnly: true, query: 'GET /failure' });
  ready();
  client.clear();
  router.dispose();
});

function ExploreDestination() {
  const location = useLocation();
  const navigate = useNavigate();
  const query = parseExploreQuery(new URLSearchParams(location.search));
  return (
    <button type="button" onClick={() => void navigate(query.servicesReturnTo!)}>
      Back to services
    </button>
  );
}
