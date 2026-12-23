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

import { afterEach, expect, it, vi } from 'vitest';
import { apiFetch } from './http-client';
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from './api-message';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

it.each(['json', 'text'] as const)('keeps the caller cancellation while reading a %s body', async reader => {
  const caller = new AbortController();
  const reason = new DOMException('Cancelled', 'AbortError');
  const response = new Response(null, { status: 200 });
  vi.spyOn(response, reader).mockImplementation(() => {
    caller.abort(reason);
    return Promise.reject(new TypeError('private response detail'));
  });
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(response));
  const sink = vi.fn();
  const request = apiMessageGet('/api/ordinary', {
    signal: caller.signal,
    ...(reader === 'text' ? { onResponseText: sink } : {})
  });
  await expect(request).rejects.toMatchObject({ cause: reason, status: 200, message: 'Invalid API response' });
  expect(sink).not.toHaveBeenCalled();
});

it('retains a deadline that interrupts a diagnostic body after the response headers arrive', async () => {
  const timer = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal);
  const timeout = new DOMException('Deadline', 'TimeoutError');
  const response = new Response(null, { status: 503 });
  vi.spyOn(response, 'json').mockImplementation(() => {
    timer.abort(timeout);
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  });
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(response));
  await expect(apiMessagePostWithErrorEnvelope('/api/ordinary', {})).rejects.toMatchObject({
    status: 503,
    cause: timeout
  });
});

it('does not publish arbitrary rejection messages as body cancellation causes', async () => {
  const caller = new AbortController();
  const response = new Response(null, { status: 200 });
  vi.spyOn(response, 'json').mockImplementation(() => {
    caller.abort(new Error('private reason'));
    return Promise.reject(new TypeError('private detail'));
  });
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(response));
  await expect(apiMessageGet('/api/ordinary', { signal: caller.signal })).rejects.toMatchObject({
    message: 'Invalid API response',
    cause: undefined
  });
});
