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
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';
import { loadSharedVariables, saveSharedVariable } from '../api/shared-variable-api';
import { useSharedVariables } from './use-shared-variables';

vi.mock('../api/shared-variable-api', () => ({ loadSharedVariables: vi.fn(), saveSharedVariable: vi.fn() }));

it('keeps a conflicting draft until the operator loads its latest revision', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const first = {
    id,
    reference: 'var:' + id + '@1',
    name: 'threshold',
    type: 'NUMBER' as const,
    version: 1,
    valueJson: '42',
    updatedAt: 1
  };
  const latest = { ...first, version: 2, reference: 'var:' + id + '@2', valueJson: '43' };
  vi.mocked(loadSharedVariables).mockResolvedValueOnce([first]).mockResolvedValueOnce([latest]);
  vi.mocked(saveSharedVariable).mockRejectedValueOnce(new Error('SHARED_VARIABLE_CONFLICT'));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => useSharedVariables(), { wrapper });
  try {
    await waitFor(() => expect(result.current.query.data).toEqual([first]));
    act(() => result.current.open(first));
    await act(() => result.current.save({ name: 'threshold', type: 'NUMBER', valueJson: '44', expectedVersion: 1 }));
    expect(result.current.error).toBe('SHARED_VARIABLE_CONFLICT');
    expect(result.current.editor).toEqual(first);
    await act(() => result.current.reloadEditor());
    expect(result.current.editor).toEqual(latest);
    expect(result.current.error).toBeUndefined();
    expect(saveSharedVariable).toHaveBeenCalledTimes(1);
  } finally {
    unmount();
    client.clear();
  }
});
