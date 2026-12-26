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
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { loadPercentileSetting } from '../api/metric-governance-api';
import { useMetricPercentiles } from './use-metric-governance';

vi.mock('../api/metric-governance-api', () => ({ loadPercentileSetting: vi.fn() }));
vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({ session: { authenticated: true, username: 'operator', workspaceId: 'west', roles: ['admin'] } })
}));

function menu(name: string) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });
  return renderHook(({ metric }) => useMetricPercentiles({ query: metric }), {
    initialProps: { metric: name },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
  });
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('preserves the inherited p95 choice in a blank draft without looking up a policy', () => {
  const { result } = menu('');
  act(() => result.current.open(true));
  expect(result.current.values.filter(value => value.startsWith('histogram_p'))).toEqual(['histogram_p95']);
  expect(loadPercentileSetting).not.toHaveBeenCalled();
});

it('checks the named metric again on reopen and drops a previous enable after a failed read', async () => {
  vi.mocked(loadPercentileSetting).mockResolvedValueOnce('enable').mockRejectedValueOnce(new Error('unavailable'));
  const { result } = menu('duration_bucket');
  act(() => result.current.open(true));
  await waitFor(() => expect(result.current.values).toContain('histogram_p99'));
  act(() => result.current.open(false));
  act(() => result.current.open(true));
  await waitFor(() => expect(result.current.unavailable).toBe(true));
  expect(result.current.values.some(value => value.startsWith('histogram_p'))).toBe(false);
});
