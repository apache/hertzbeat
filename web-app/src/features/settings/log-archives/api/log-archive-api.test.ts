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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import { loadArchivePolicy, replaceArchiveRules } from './log-archive-api';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn(), apiMessagePut: vi.fn() }));
const rules = [
  { name: 'errors', query: 'status:error' },
  { name: 'all', query: '*' }
];
const document = { workspace: 'default', destination: null, policy: { revision: 4, rules, deliveries: {} } };
const signal = new AbortController().signal;

describe('workspace log archive policy', () => {
  beforeEach(() => vi.clearAllMocks());
  it('preserves rule order and a destination that was removed after configuration', async () => {
    vi.mocked(apiMessageGet).mockResolvedValue(document);
    expect(await loadArchivePolicy('default', signal)).toEqual(document);
    expect(apiMessageGet).toHaveBeenCalledWith('/api/logs/archives', { signal });
  });
  it('accepts only the signed workspace on read and write', async () => {
    vi.mocked(apiMessageGet).mockResolvedValue({ ...document, workspace: 'other' });
    vi.mocked(apiMessagePut).mockResolvedValue({ ...document, workspace: 'other' });
    await expect(loadArchivePolicy('default', signal)).rejects.toThrow('workspace');
    await expect(replaceArchiveRules('default', 3, rules)).rejects.toThrow('workspace');
  });
  it('checks the saved order and revision as well as rule contents', async () => {
    vi.mocked(apiMessagePut).mockResolvedValue(document);
    expect(await replaceArchiveRules('default', 3, rules)).toEqual(document);
    expect(apiMessagePut).toHaveBeenCalledWith(
      '/api/logs/archives',
      { revision: 3, rules },
      { preserveErrorEnvelope: true }
    );
    await expect(replaceArchiveRules('default', 2, rules)).rejects.toThrow('submitted change');
    await expect(replaceArchiveRules('default', 3, [...rules].reverse())).rejects.toThrow('submitted change');
    await expect(replaceArchiveRules('default', 3, [{ name: 'errors', query: '*' }, rules[1]!])).rejects.toThrow(
      'submitted change'
    );
  });
  it('rejects an unrenderable delivery timestamp', async () => {
    vi.mocked(apiMessageGet).mockResolvedValue({
      ...document,
      policy: {
        ...document.policy,
        deliveries: {
          all: {
            state: 'written',
            objectKey: 'part.json.gz',
            reason: null,
            attemptedAt: Number.MAX_SAFE_INTEGER,
            lastSuccessAt: 22
          }
        }
      }
    });
    await expect(loadArchivePolicy('default', signal)).rejects.toThrow();
  });
});
