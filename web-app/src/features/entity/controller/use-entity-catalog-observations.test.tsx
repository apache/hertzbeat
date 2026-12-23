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
import type { PropsWithChildren } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import { defaultEntityQuery } from '../model/entity-view-model';
import { useEntityCatalogObservations } from './use-entity-catalog-observations';

const session = vi.hoisted(() => ({ workspaceId: 'one', username: 'operator', roles: ['USER'] }));
const directory = vi.hoisted(() => vi.fn());
vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session }) }));
vi.mock('@/features/services', () => ({ loadServiceDirectory: directory }));

afterEach(cleanup);
it('admits only admins and immediately discards old observations when moving workspaces', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const identity = { serviceName: 'billing', serviceNamespace: null, deploymentEnvironment: 'dev' };
  directory.mockResolvedValueOnce({
    state: 'ready',
    totalElements: 1,
    content: [{ identity, entity: null, signals: ['logs'] }]
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <MemoryRouter initialEntries={['/entities?start=1000&end=61000']}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
  const hook = renderHook(() => useEntityCatalogObservations(defaultEntityQuery), { wrapper });
  await waitFor(() => expect(hook.result.current.view?.rows).toHaveLength(1));
  expect(hook.result.current.view?.registration).toBeUndefined();
  session.roles = ['ADMIN'];
  hook.rerender();
  expect(hook.result.current.view?.registration?.open).toBeTypeOf('function');
  directory.mockRejectedValueOnce(new Error('denied'));
  session.workspaceId = 'two';
  hook.rerender();
  expect(hook.result.current.view?.rows).toEqual([]);
  expect(hook.result.current.view?.registration).toBeUndefined();
  await waitFor(() => expect(hook.result.current.view?.kind).toBe('error'));
  expect(directory).toHaveBeenLastCalledWith({ start: 1000, end: 61000, pageIndex: 0 }, 'two', expect.any(AbortSignal));
});
