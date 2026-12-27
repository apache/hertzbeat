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
import {
  estimateArchive,
  listArchiveResults,
  loadArchiveResult,
  retainArchiveResult,
  searchArchive
} from './archive-history-api';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn(), apiMessagePut: vi.fn() }));
const id = 'e57b6341-519a-4ab1-aa9b-bb5933890e31';
const source = { archive: 'files', query: '@file.name:report', start: 20, end: 30 };
const scan = { objects: 3, compressedBytes: 2187 };
const info = {
  workspace: 'west',
  id,
  source,
  createdAt: 50,
  expiresAt: 100000,
  name: null,
  days: null,
  scan,
  matches: 1
};
const record = {
  objectKey: 'k.json.gz',
  uid: 'row',
  timeNs: '1796566061626654000',
  observedNs: '0',
  service: 'files',
  severity: 'INFO',
  snapshot: '{"intValue":"9007199254740993"}'
};
const view = { info, records: [record] };
const signal = new AbortController().signal;
describe('archive results', () => {
  beforeEach(() => vi.clearAllMocks());
  it('encodes the authored filter and interval in the size estimate', async () => {
    vi.mocked(apiMessageGet).mockResolvedValue(scan);
    expect(await estimateArchive({ ...source, query: '@f:"a&b"' })).toEqual(scan);
    const url = new URL(vi.mocked(apiMessageGet).mock.calls[0]![0], 'http://example.test');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      archive: 'files',
      query: '@f:"a&b"',
      start: '20',
      end: '30'
    });
  });
  it('rejects mismatched result identity, workspace, query and row count', async () => {
    vi.mocked(apiMessagePut).mockResolvedValue(view);
    expect((await searchArchive('west', id, source)).records[0]).toEqual(record);
    await expect(searchArchive('west', id, { ...source, end: 31 })).rejects.toThrow('search');
    vi.mocked(apiMessageGet).mockResolvedValue(view);
    await expect(loadArchiveResult('east', id, signal)).rejects.toThrow('identity');
    await expect(loadArchiveResult('west', 'other-id', signal)).rejects.toThrow('identity');
    vi.mocked(apiMessageGet).mockResolvedValue({ ...view, records: [] });
    await expect(loadArchiveResult('west', id, signal)).rejects.toThrow('population');
  });
  it('requires the submitted retention and workspace on the returned view and list', async () => {
    vi.mocked(apiMessagePut).mockResolvedValue({ ...view, info: { ...info, days: 7, name: 'Receipts' } });
    expect((await retainArchiveResult('west', id, 'Receipts', 7)).info.name).toBe('Receipts');
    await expect(retainArchiveResult('west', id, 'Receipts', 30)).rejects.toThrow('retention');
    vi.mocked(apiMessageGet).mockResolvedValue({
      workspace: 'west',
      items: [{ ...info, workspace: 'east' }],
      more: false
    });
    await expect(listArchiveResults('west', 0, signal)).rejects.toThrow('workspace');
  });
});
