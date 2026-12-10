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
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';
import { useMaintenanceAction } from './use-workflow-maintenance';
it('blocks two clicks in the same render and releases the guard after failure', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(useMaintenanceAction, { wrapper });
  let reject!: (error: Error) => void;
  const operation = vi.fn(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      })
  );
  let first!: Promise<void>;
  act(() => {
    first = result.current.perform(operation);
    void result.current.perform(operation);
  });
  expect(operation).toHaveBeenCalledTimes(1);
  await act(async () => {
    reject(new Error('offline'));
    await first;
  });
  expect(result.current.failed).toBe(true);
  expect(result.current.busy).toBe(false);
  const retry = vi.fn().mockResolvedValue(undefined);
  await act(async () => {
    await result.current.perform(retry);
  });
  expect(retry).toHaveBeenCalledTimes(1);
});
