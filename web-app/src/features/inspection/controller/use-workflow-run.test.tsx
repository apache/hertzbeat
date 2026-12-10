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
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useWorkflowRun } from './use-workflow-queries';
const api = vi.hoisted(() => ({ load: vi.fn(), cancel: vi.fn(), actions: vi.fn() }));
vi.mock('../api/workflow-api', () => ({
  loadWorkflowRun: api.load,
  cancelWorkflowRun: api.cancel,
  loadWorkflowActions: api.actions
}));
beforeEach(() => {
  vi.resetAllMocks();
  api.load.mockResolvedValue({ id: 'run', status: 'RUNNING', cancelRequested: false });
  api.actions.mockResolvedValue([]);
});
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useWorkflowRun('run'), { wrapper });
}
it('sends one cancellation for repeated clicks and retains the accepted result', async () => {
  let finish: (value: unknown) => void = () => undefined;
  api.cancel.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const { result } = mount();
  await waitFor(() => expect(result.current.active).toBe(true));
  let pending: Promise<void> | undefined;
  act(() => {
    pending = result.current.cancel();
    void result.current.cancel();
  });
  expect(api.cancel).toHaveBeenCalledTimes(1);
  expect(result.current.cancelling).toBe(true);
  await act(async () => {
    finish({ id: 'run', status: 'CANCELLED', cancelRequested: true });
    await pending;
  });
  expect(result.current.run.data?.status).toBe('CANCELLED');
  expect(result.current.cancelling).toBe(false);
});
it('allows a deliberate retry after cancellation fails, clearing stale failure feedback', async () => {
  api.cancel.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({
    id: 'run',
    status: 'CANCELLED',
    cancelRequested: true
  });
  const { result } = mount();
  await waitFor(() => expect(result.current.active).toBe(true));
  await act(() => result.current.cancel());
  expect(result.current.failed).toBe(true);
  expect(result.current.cancelling).toBe(false);
  await act(() => result.current.cancel());
  expect(result.current.failed).toBe(false);
  expect(result.current.run.data?.status).toBe('CANCELLED');
});

it('converges to a completed run when completion wins the cancellation race', async () => {
  const { result } = mount();
  await waitFor(() => expect(result.current.active).toBe(true));
  api.load.mockResolvedValue({ id: 'run', status: 'SUCCEEDED', cancelRequested: false });
  api.cancel.mockRejectedValueOnce(new Error('WORKFLOW_RUN_NOT_ACTIVE'));
  await act(() => result.current.cancel());
  expect(result.current.run.data?.status).toBe('SUCCEEDED');
  expect(result.current.active).toBe(false);
  expect(result.current.failed).toBe(false);
});
