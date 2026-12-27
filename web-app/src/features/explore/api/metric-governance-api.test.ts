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

import { expect, it, vi } from 'vitest';
import { apiMessageGet, apiMessagePost } from '@/core/http/api-message';
import { loadPercentileSetting, previewGovernance } from './metric-governance-api';

vi.mock('@/core/http/api-message', () => ({ apiMessagePost: vi.fn(), apiMessageGet: vi.fn() }));
const draft = { kind: 'historical' as const, setting: 'restore' as const, prefix: 'latency', start: 10, end: 20 };
it('keeps a width rejection distinct from a valid empty prefix', async () => {
  vi.mocked(apiMessagePost).mockResolvedValueOnce({
    state: 'narrow_prefix',
    matched: 101,
    rows: [],
    applicable: false,
    receipt: null
  });
  expect((await previewGovernance(draft)).state).toBe('narrow_prefix');
  vi.mocked(apiMessagePost).mockResolvedValueOnce({
    state: 'empty',
    matched: 0,
    rows: [],
    applicable: false,
    receipt: 'a'.repeat(64)
  });
  expect((await previewGovernance(draft)).state).toBe('empty');
});
it('rejects an unknown capability response instead of offering percentile queries', async () => {
  vi.mocked(apiMessageGet).mockResolvedValue({ enabled: true });
  await expect(loadPercentileSetting('latency', 'external', new AbortController().signal)).rejects.toThrow();
});

it('rejects an applicable empty selection and an unrelated preview metric', async () => {
  vi.mocked(apiMessagePost).mockResolvedValueOnce({
    state: 'empty',
    matched: 0,
    rows: [],
    applicable: true,
    receipt: 'b'.repeat(64)
  });
  await expect(previewGovernance(draft)).rejects.toThrow();
  vi.mocked(apiMessagePost).mockResolvedValueOnce({
    state: 'ready',
    matched: 1,
    rows: [
      {
        metric: 'other',
        key: 'other',
        revision: 3,
        current: 'disable',
        previous: 'enable',
        proposed: 'enable'
      }
    ],
    applicable: true,
    receipt: 'b'.repeat(64)
  });
  await expect(previewGovernance(draft)).rejects.toThrow();
});
