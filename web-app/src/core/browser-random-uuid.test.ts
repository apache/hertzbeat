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

import { installBrowserRandomUuid } from './browser-random-uuid';

afterEach(() => vi.unstubAllGlobals());

it('keeps the native implementation and skips providers without random bytes', () => {
  const native = { randomUUID: vi.fn(), getRandomValues: vi.fn() };
  vi.stubGlobal('crypto', native);
  const existing = native.randomUUID;
  installBrowserRandomUuid();
  expect(native.randomUUID).toBe(existing);
  expect(native.getRandomValues).not.toHaveBeenCalled();

  vi.stubGlobal('crypto', {});
  installBrowserRandomUuid();
  expect(crypto).not.toHaveProperty('randomUUID');
  vi.stubGlobal('crypto', undefined);
  expect(installBrowserRandomUuid).not.toThrow();
});

it('sets the v4 and variant bits and requests fresh random bytes for each call', () => {
  const getRandomValues = vi.fn((buffer: Uint8Array) => buffer.fill(255));
  const provider: { getRandomValues: typeof getRandomValues; randomUUID?: () => string } = { getRandomValues };
  vi.stubGlobal('crypto', provider);
  installBrowserRandomUuid();
  const first = provider.randomUUID;
  expect(crypto.randomUUID()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
  installBrowserRandomUuid();
  expect(provider.randomUUID).toBe(first);
  getRandomValues.mockImplementationOnce(buffer => buffer.fill(0));
  expect(crypto.randomUUID()).toBe('00000000-0000-4000-8000-000000000000');
  expect(getRandomValues).toHaveBeenCalledTimes(2);
});
