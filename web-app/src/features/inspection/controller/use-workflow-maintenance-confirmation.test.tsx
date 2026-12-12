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
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as api from '../api/workflow-maintenance-api';
import { useWorkflowMaintenance } from './use-workflow-maintenance';
vi.mock('../api/workflow-maintenance-api');
afterEach(cleanup);
const id = '27885b38-fe87-45ca-8e46-3cd9aafefaa1';
const original = { id, name: 'Synthetic', runs: 2, versions: 1, checkpoints: 0, scheduleEnabled: true, token: 'first' };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.loadDeletionPreview).mockResolvedValue(original);
  vi.mocked(api.loadPublishedRevisions).mockResolvedValue([]);
  vi.mocked(api.loadMaintenanceHistory).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(api.deleteWorkflow).mockResolvedValue({
    id,
    kind: 'WORKFLOW',
    runIds: [],
    checkpointIds: [],
    state: 'DONE'
  });
});
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useWorkflowMaintenance(id, vi.fn()), { wrapper });
}
it('invalidates old schedule consent on refetch and never submits the replacement token', async () => {
  const { result } = setup();
  act(() => result.current.ask('workflow'));
  await waitFor(() => expect(result.current.preview.data?.token).toBe('first'));
  act(() => result.current.setStopSchedule(true));
  vi.mocked(api.loadDeletionPreview).mockResolvedValue({ ...original, token: 'schedule-changed' });
  await act(async () => {
    await result.current.preview.refetch();
  });
  await waitFor(() => expect(result.current.stopSchedule).toBe(false));
  await act(async () => {
    await result.current.confirm();
  });
  expect(api.deleteWorkflow).not.toHaveBeenCalled();
});
it('preserves consent for identical refetch and suppresses repeated confirmation', async () => {
  const { result } = setup();
  act(() => result.current.ask('workflow'));
  await waitFor(() => expect(result.current.preview.data?.token).toBe('first'));
  act(() => result.current.setStopSchedule(true));
  await act(async () => {
    await result.current.preview.refetch();
  });
  expect(result.current.stopSchedule).toBe(true);
  await act(async () => {
    await Promise.all([result.current.confirm(), result.current.confirm()]);
  });
  expect(api.deleteWorkflow).toHaveBeenCalledTimes(1);
  expect(api.deleteWorkflow).toHaveBeenCalledWith(expect.any(String), id, 'first', true);
});
it('cancel and reopen require new consent for the latest preview', async () => {
  const { result } = setup();
  act(() => result.current.ask('workflow'));
  await waitFor(() => expect(result.current.preview.data?.token).toBe('first'));
  act(() => result.current.setStopSchedule(true));
  act(() => result.current.cancel());
  vi.mocked(api.loadDeletionPreview).mockResolvedValue({ ...original, token: 'second' });
  act(() => result.current.ask('workflow'));
  await waitFor(() => expect(result.current.preview.data?.token).toBe('second'));
  await waitFor(() => expect(result.current.stopSchedule).toBe(false));
  await act(async () => {
    await result.current.confirm();
  });
  expect(api.deleteWorkflow).not.toHaveBeenCalled();
  act(() => result.current.setStopSchedule(true));
  await act(async () => {
    await result.current.confirm();
  });
  expect(api.deleteWorkflow).toHaveBeenCalledWith(expect.any(String), id, 'second', true);
});

it('keeps impact drift invalidated even when the original preview returns', async () => {
  const { result } = setup();
  act(() => result.current.ask('workflow'));
  await waitFor(() => expect(result.current.deletionSnapshot?.token).toBe('first'));
  act(() => result.current.setStopSchedule(true));
  vi.mocked(api.loadDeletionPreview).mockResolvedValue({ ...original, runs: 3 });
  await act(async () => {
    await result.current.preview.refetch();
  });
  await waitFor(() => expect(result.current.confirmationInvalidated).toBe(true));
  expect(result.current.deletionSnapshot?.runs).toBe(2);
  vi.mocked(api.loadDeletionPreview).mockResolvedValue(original);
  await act(async () => {
    await result.current.preview.refetch();
  });
  await waitFor(() => expect(result.current.preview.data?.runs).toBe(2));
  act(() => result.current.setStopSchedule(true));
  expect(result.current.stopSchedule).toBe(false);
  await act(async () => {
    await result.current.confirm();
  });
  expect(api.deleteWorkflow).not.toHaveBeenCalled();
});
