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
import { afterEach, expect, it, vi } from 'vitest';
import { apiFetch } from './http-client';
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('retains ordinary timeout and combines a bounded override with caller cancellation', async () => {
  const timeout = new AbortController();
  const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  vi.stubGlobal('fetch', fetchMock);
  await apiFetch('/api/ordinary');
  expect(timeoutSpy).toHaveBeenLastCalledWith(30_000);
  const caller = new AbortController();
  await apiFetch('/api/inspection-authoring/proposals', { method: 'POST', timeoutMs: 65_000, signal: caller.signal });
  expect(timeoutSpy).toHaveBeenLastCalledWith(65_000);
  const options = fetchMock.mock.lastCall![1]!;
  expect(options).not.toHaveProperty('timeoutMs');
  expect(options.credentials).toBe('same-origin');
  expect(options.signal?.aborted).toBe(false);
  caller.abort();
  expect(options.signal?.aborted).toBe(true);
  await expect(apiFetch('/api/ordinary', { timeoutMs: Infinity })).rejects.toThrow('Invalid request timeout');
});

it('extends header admission only for an explicit generation budget', async () => {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => new AbortController().signal);
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_input, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('Synthetic timeout', 'TimeoutError')), {
            once: true
          });
        })
    )
  );
  let settled = false;
  const request = apiFetch('/api/inspection-authoring/proposals', { method: 'POST', timeoutMs: 65_000 });
  const outcome = request.catch(error => {
    settled = true;
    return error as Error;
  });
  await vi.advanceTimersByTimeAsync(30_001);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(35_000);
  expect(await outcome).toMatchObject({ name: 'TimeoutError' });
  const ordinary = apiFetch('/api/ordinary').catch(error => error as Error);
  await vi.advanceTimersByTimeAsync(30_001);
  expect(await ordinary).toMatchObject({ name: 'TimeoutError' });
});

it('continues to forward cancellation after headers on browsers without AbortSignal.any', async () => {
  const anyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!;
  Object.defineProperty(AbortSignal, 'any', { ...anyDescriptor, value: undefined });
  try {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
    vi.stubGlobal('fetch', fetchMock);
    const caller = new AbortController();
    await apiFetch('/api/ordinary', { signal: caller.signal });
    const reason = new DOMException('Navigation cancelled', 'AbortError');
    caller.abort(reason);
    expect(fetchMock.mock.lastCall![1]!.signal?.reason).toBe(reason);
  } finally {
    Object.defineProperty(AbortSignal, 'any', anyDescriptor);
  }
});
