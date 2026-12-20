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
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import type { ReactNode } from 'react';
import { it, vi, expect, afterEach } from 'vitest';
import { useTraceServiceEvidence } from './use-trace-service-evidence';
import type { TraceServiceScope } from '../model/trace-service-evidence';

const api = vi.hoisted(() => ({ names: vi.fn(), load: vi.fn(), red: vi.fn() }));
vi.mock('../api/trace-service-metrics-api', () => ({
  loadTraceServiceMetricCandidates: api.names,
  loadTraceServiceMetric: api.load
}));
vi.mock('@/features/services', () => ({ loadServiceObservation: api.red }));
vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session: { workspaceId: 'ops-1' } }) }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const scope: TraceServiceScope = {
  serviceName: 'checkout',
  serviceNamespace: 'shop',
  environment: 'prod',
  start: 100,
  end: 200
};
function renderEvidence() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    ({ service, current }: { service: TraceServiceScope; current: boolean }) =>
      useTraceServiceEvidence({ scope: service, metrics: true, red: true }, 'agent-1', 0, current),
    { wrapper, initialProps: { service: scope, current: true } }
  );
}
it('scopes lazy evidence to the active workspace, service, selection and window', async () => {
  api.names.mockResolvedValue(['requests', 'latency']);
  api.load.mockResolvedValue({ state: 'empty' });
  api.red.mockResolvedValue(null);
  const { result, rerender } = renderEvidence();
  expect(api.names).not.toHaveBeenCalled();
  expect(api.red).not.toHaveBeenCalled();
  act(() => result.current.setExpanded?.(true));
  await waitFor(() => expect(result.current.metrics?.selected).toBe('requests'));
  expect(api.red).toHaveBeenCalledWith(scope, 'ops-1', expect.any(AbortSignal));
  act(() => result.current.metrics?.select('latency'));
  await waitFor(() => expect(api.load).toHaveBeenLastCalledWith(scope, 'latency', expect.any(AbortSignal)));
  const service = { ...scope, serviceName: 'payment', start: 300, end: 400 };
  rerender({ service, current: false });
  expect(result.current.metrics?.state.state).toBe('loading');
  expect(result.current.metrics?.selected).toBeUndefined();
  expect(api.names).toHaveBeenCalledOnce();
  rerender({ service, current: true });
  await waitFor(() => expect(result.current.metrics?.selected).toBe('requests'));
  expect(api.load).toHaveBeenLastCalledWith(service, 'requests', expect.any(AbortSignal));
  expect(api.red).toHaveBeenLastCalledWith(service, 'ops-1', expect.any(AbortSignal));
  act(() => result.current.setExpanded?.(false));
  expect(result.current.metrics).toBeUndefined();
});
it('cancels obsolete candidates before they can start a sample read', async () => {
  api.names.mockImplementationOnce(() => new Promise<string[]>(() => {})).mockResolvedValue(['cart_total']);
  api.red.mockResolvedValue(null);
  const { result, rerender } = renderEvidence();
  act(() => result.current.setExpanded?.(true));
  await waitFor(() => expect(api.names).toHaveBeenCalledOnce());
  const oldRead = api.names.mock.calls[0]?.[1] as AbortSignal;
  const service = { ...scope, start: 300, end: 400 };
  api.load.mockResolvedValue({ state: 'empty' });
  rerender({ service, current: true });
  await waitFor(() => expect(oldRead.aborted).toBe(true));
  await waitFor(() => expect(result.current.metrics?.state.state).toBe('empty'));
  expect(api.load).toHaveBeenCalledExactlyOnceWith(service, 'cart_total', expect.any(AbortSignal));
});
