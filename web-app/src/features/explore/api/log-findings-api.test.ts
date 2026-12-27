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
import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import type { LogFindingCell } from '../model/log-finding';
import { listLogFindings, saveLogFinding } from './log-findings-api';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn(), apiMessagePut: vi.fn() }));
const key = 'aaefaa17-c75a-4cb7-b4cf-cdbc30274ccc';
const query = {
  signal: 'logs',
  source: 'external',
  timeRange: 'last-30m',
  timeZone: 'UTC',
  start: 1000,
  end: 2000
} as const;
const record = {
  logRecordUid: 'ordered-log',
  timeUnixNano: '1500000000',
  observedTimeUnixNano: null,
  severityNumber: 17,
  severityText: 'ERROR',
  body: 'Duplicate order',
  attributes: { order: [7, 3] },
  droppedAttributesCount: null,
  traceId: null,
  spanId: null,
  traceFlags: null,
  resource: { owner: 'orders', region: 'west' },
  resourceSchemaUrl: null,
  instrumentationScope: null,
  scopeSchemaUrl: null
};
const cell: LogFindingCell = { kind: 'log', title: 'Orders', query, record, note: undefined };

it('submits an exact snapshot on initial capture', async () => {
  const snapshot = JSON.stringify(cell).replace('[7,3]', '[9007199254740993,1.0000000000000000000000000001]');
  vi.mocked(apiMessagePut).mockResolvedValue({ key, revision: 0, cell: JSON.parse(snapshot) });
  await expect(saveLogFinding({ key, revision: null, cell: { title: cell.title, snapshot } })).resolves.toMatchObject({
    key
  });
  expect(apiMessagePut).toHaveBeenLastCalledWith('/api/log-findings/' + key, {
    revision: null,
    cell: { kind: 'logSnapshot', snapshot }
  });
});

it('accepts reordered object keys and omitted optional fields in the saved JSON document', async () => {
  const returned = {
    kind: cell.kind,
    title: cell.title,
    query,
    record: { ...record, resource: { region: 'west', owner: 'orders' } }
  };
  vi.mocked(apiMessagePut).mockResolvedValue({ key, revision: 0, cell: returned });
  await expect(saveLogFinding({ key, revision: null, cell })).resolves.toMatchObject({ key, revision: 0 });
});

it('rejects a returned snapshot whose array order changed', async () => {
  vi.mocked(apiMessagePut).mockResolvedValue({
    key,
    revision: 0,
    cell: { ...cell, record: { ...record, attributes: { order: [3, 7] } } }
  });
  await expect(saveLogFinding({ key, revision: null, cell })).rejects.toThrow('Finding save response mismatch');
});

const oldKey = '0623c103-6d23-4e90-8f6a-7421dbe3b998';

it('sends only the edited annotation for an existing snapshot', async () => {
  const annotated = { ...cell, title: 'Checked order', note: 'Read the original' };
  vi.mocked(apiMessagePut).mockResolvedValue({ key, revision: 7, cell: annotated });
  await expect(saveLogFinding({ key, revision: 6, cell: annotated })).resolves.toMatchObject({ revision: 7 });
  expect(apiMessagePut).toHaveBeenLastCalledWith('/api/log-findings/' + key, {
    revision: 6,
    annotation: { title: annotated.title, note: annotated.note }
  });
});

const legacy = { ...cell, title: 'Older orders', query: { ...query, logReferenceJoin: '{}' } };

it('preserves page order, exact identities and paging when one stored cell cannot be reopened', async () => {
  const signal = new AbortController().signal;
  const healthy = { key, revision: 4, cell: { ...cell, query: { ...query, searchSyntax: 'structured-v1' } } };
  vi.mocked(apiMessageGet).mockResolvedValue({
    hasNext: true,
    items: [{ key: oldKey, revision: 7, cell: legacy }, healthy]
  });
  await expect(listLogFindings(2, signal)).resolves.toEqual({
    hasNext: true,
    items: [{ key: oldKey, revision: 7, cell: null, title: legacy.title }, healthy]
  });
  expect(apiMessageGet).toHaveBeenCalledWith('/api/log-findings?page=2', { signal });
});

it.each([null, 'old format', { title: '   ' }, { title: 'x'.repeat(121) }])(
  'identifies an unsupported cell with its own key when it has no usable title',
  async value => {
    vi.mocked(apiMessageGet).mockResolvedValue({ items: [{ key, revision: 0, cell: value }], hasNext: false });
    await expect(listLogFindings(0, new AbortController().signal)).resolves.toEqual({
      items: [{ key, revision: 0, cell: null, title: key }],
      hasNext: false
    });
  }
);

it.each([
  { key: 'unknown', revision: 7 },
  { key, revision: -1 },
  { key, revision: 1.5 },
  { key, revision: 2 ** 53 }
])('refuses recovery without a valid identity and revision', async identity => {
  vi.mocked(apiMessageGet).mockResolvedValue({ items: [{ ...identity, cell: legacy }], hasNext: false });
  await expect(listLogFindings(0, new AbortController().signal)).rejects.toThrow();
});

it('keeps unsupported cells out of save responses', async () => {
  vi.mocked(apiMessagePut).mockResolvedValue({ key, revision: 0, cell: legacy });
  await expect(saveLogFinding({ key, revision: null, cell })).rejects.toThrow();
});
