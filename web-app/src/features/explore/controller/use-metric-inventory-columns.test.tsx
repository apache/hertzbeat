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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import { ApiMessageError } from '@/core/http/api-message';
import { loadInventoryColumns, saveInventoryColumns, type InventoryDocument } from '../api/metric-inventory-layout-api';
import { defaultInventoryLayout } from '../model/metric-inventory-columns';
import { useMetricInventoryColumns } from './use-metric-inventory-columns';

vi.mock('../api/metric-inventory-layout-api', () => ({ loadInventoryColumns: vi.fn(), saveInventoryColumns: vi.fn() }));
let saved: InventoryDocument | null;
const customized = {
  visible: ['description', 'metricName'] as ('description' | 'metricName')[],
  widths: { description: 240 }
};
beforeEach(() => {
  saved = null;
  vi.mocked(loadInventoryColumns).mockImplementation(() => Promise.resolve(saved));
  vi.mocked(saveInventoryColumns).mockImplementation((revision, layout) => {
    if ((saved?.revision ?? null) !== revision) return Promise.reject(new ApiMessageError('conflict', { status: 409 }));
    saved = { revision: crypto.randomUUID(), layout };
    return Promise.resolve(saved);
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function mount() {
  const client = new QueryClient();
  const session = { username: 'operator', workspaceId: 'workspace', authenticated: true, roles: [], expiresAt: null };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <SessionContext.Provider value={{ session, loading: false, retry: vi.fn() }}>{children}</SessionContext.Provider>
    </QueryClientProvider>
  );
  return renderHook(useMetricInventoryColumns, { wrapper });
}

it('saves column sizes across independent profiles and resets server preferences', async () => {
  const first = mount();
  await waitFor(() => expect(first.result.current.locked).toBe(false));
  expect(saveInventoryColumns).not.toHaveBeenCalled();
  act(() => first.result.current.resize('metricName', 360));
  await waitFor(() => expect(first.result.current.widths.metricName).toBe(360));
  first.unmount();
  const second = mount();
  await waitFor(() => expect(second.result.current.widths.metricName).toBe(360));
  act(() => second.result.current.reset());
  await waitFor(() => expect(second.result.current).toMatchObject(defaultInventoryLayout));
  expect(saveInventoryColumns).toHaveBeenCalledTimes(2);
});

it('does not publish an unconfirmed layout and can retry a failed write', async () => {
  vi.mocked(saveInventoryColumns).mockRejectedValueOnce(new Error('save failed'));
  const hook = mount();
  await waitFor(() => expect(hook.result.current.locked).toBe(false));
  act(() => hook.result.current.resize('metricName', 320));
  await waitFor(() => expect(hook.result.current.failed).toBe(true));
  expect(hook.result.current).toMatchObject(defaultInventoryLayout);
  act(() => hook.result.current.retry());
  await waitFor(() => expect(hook.result.current.locked).toBe(false));
  act(() => hook.result.current.resize('metricName', 320));
  await waitFor(() => expect(hook.result.current.widths.metricName).toBe(320));
});

it('requires a successful read before writing and reloads a conflicting account edit', async () => {
  vi.mocked(loadInventoryColumns).mockRejectedValueOnce(new Error('read failed'));
  const hook = mount();
  await waitFor(() => expect(hook.result.current.failed).toBe(true));
  act(() => hook.result.current.toggle('description'));
  expect(saveInventoryColumns).not.toHaveBeenCalled();
  act(() => hook.result.current.retry());
  await waitFor(() => expect(hook.result.current.locked).toBe(false));
  saved = { revision: crypto.randomUUID(), layout: customized };
  act(() => hook.result.current.resize('metricName', 224));
  await waitFor(() => expect(hook.result.current.failed).toBe(true));
  act(() => hook.result.current.retry());
  await waitFor(() => expect(hook.result.current.visible).toEqual(customized.visible));
});
