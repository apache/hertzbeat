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

import type { TFunction } from 'i18next';
import { expect, it, vi } from 'vitest';
import { apiFetch } from '@/core/http/http-client';
import { buildCalculatedPageRequest } from '../api/explore-log-calculated-v2-api';
import { recordDownload } from './log-record-download';
import type { LogRow } from '../model/explore-signal-contract';

vi.mock('@/core/http/http-client', () => ({ apiFetch: vi.fn() }));
const row = (i: number): LogRow => ({
  logRecordUid: 'r' + i,
  timeUnixNano: '1750000000000000001',
  observedTimeUnixNano: null,
  severityNumber: 9,
  severityText: 'INFO',
  body: 'quote "one"\nnext',
  attributes: {},
  droppedAttributesCount: null,
  traceId: null,
  spanId: null,
  traceFlags: null,
  resource: null,
  resourceSchemaUrl: null,
  instrumentationScope: null,
  scopeSchemaUrl: null
});
const options = {
  query: { signal: 'logs' as const, timeRange: 'last-15m' as const, query: 'service', sort: 'oldest' as const },
  window: { from: 1000, to: 2000 },
  page: { content: [row(1000)], number: 50, size: 20, totalPages: 51, totalElements: 1001 },
  columns: [{ kind: 'time' as const }, { kind: 'message' as const }],
  standardize: true,
  t: ((key: string) => key) as TFunction
};
function response(content: LogRow[], pageIndex: number, pageSize: number, totalElements = 1001) {
  return new Response(JSON.stringify({ code: 0, data: { content, pageIndex, pageSize, totalElements } }));
}
function requestUrl(input: RequestInfo | URL) {
  return new URL(input instanceof Request ? input.url : input, 'http://local');
}
const first = () => Array.from({ length: 1000 }, (_, i) => row(i));
const request = vi.mocked(apiFetch);
it('reads every signed batch with the applied search, order and fixed window, and writes one CSV header', async () => {
  request
    .mockReset()
    .mockResolvedValueOnce(response(first(), 0, 1000))
    .mockResolvedValueOnce(response([row(1000)], 1, 1000));
  const out = await recordDownload(options, 'all', 'csv', new AbortController().signal);
  const csv = await out.data.text();
  expect(csv.split('\r\n')).toHaveLength(1002);
  expect(csv.match(/logRecordUid/gu)).toHaveLength(1);
  expect(csv).toContain(`"r1000","'1750000000000000001","quote ""one""\nnext"`);
  const urls = request.mock.calls.map(([url]) => requestUrl(url));
  expect(urls.map(u => u.searchParams.get('pageIndex'))).toEqual(['0', '1']);
  for (const u of urls)
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      search: 'service',
      sort: 'oldest',
      start: '1000',
      end: '2000',
      pageSize: '1000'
    });
});
it.each(['short', 'drift', 'duplicate', 'anchor', 'failure'] as const)(
  'rejects an incomplete or changed export (%s)',
  async kind => {
    request
      .mockReset()
      .mockResolvedValueOnce(response(first(), 0, 1000))
      .mockResolvedValueOnce(
        kind === 'failure'
          ? new Response(null, { status: 503 })
          : response(
              kind === 'short' ? [] : [row(kind === 'duplicate' ? 0 : kind === 'anchor' ? 1234 : 1000)],
              1,
              1000,
              kind === 'drift' ? 1002 : 1001
            )
      );
    await expect(recordDownload(options, 'all', 'json', new AbortController().signal)).rejects.toThrow();
  }
);
it('enforces the row limit and respects cancellation before issuing any request', async () => {
  request.mockReset();
  const optionsOver = { ...options, page: { ...options.page, totalElements: 100001 } };
  await expect(recordDownload(optionsOver, 'all', 'csv', new AbortController().signal)).rejects.toThrow('recordLimit');
  await expect(recordDownload(options, 'all', 'csv', AbortSignal.abort())).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it.each(['csv', 'json'] as const)('includes the file framing in the 64 MiB %s limit', async format => {
  const limit = 64 * 1024 * 1024;
  request
    .mockReset()
    .mockResolvedValueOnce(response([row(1000)], 50, 20))
    .mockResolvedValueOnce(response([row(1000)], 50, 20));
  // Simulate the measured chunk sizes without allocating two 64 MiB test blobs.
  const size = vi
    .spyOn(Blob.prototype, 'size', 'get')
    .mockReturnValueOnce(limit - 3)
    .mockReturnValueOnce(limit - 2);
  try {
    await expect(recordDownload(options, 'current', format, new AbortController().signal)).resolves.toHaveProperty(
      'data'
    );
    await expect(recordDownload(options, 'current', format, new AbortController().signal)).rejects.toThrow('size');
  } finally {
    size.mockRestore();
  }
});
it('keeps native integer tokens and structured types in source JSON and exact text in CSV', async () => {
  const sample = { ...row(1000), body: { id: 0 }, attributes: { identifier: 0 } };
  const raw = JSON.stringify({ code: 0, data: { content: [sample], pageIndex: 50, pageSize: 20, totalElements: 1001 } })
    .replace('"id":0', '"id":9223372036854775807')
    .replace('"identifier":0', '"identifier":-9223372036854775808');
  request.mockReset().mockImplementation(() => Promise.resolve(new Response(raw)));
  const selection = {
    ...options,
    columns: [
      { kind: 'message' as const },
      { kind: 'field' as const, scope: 'attributes' as const, path: ['identifier'] }
    ]
  };
  const asCsv = await recordDownload(selection, 'current', 'csv', new AbortController().signal);
  expect(await asCsv.data.text()).toContain(`"{""id"":9223372036854775807}","'-9223372036854775808"`);
  const asJson = await recordDownload(selection, 'current', 'json', new AbortController().signal);
  expect(await asJson.data.text()).toBe('[' + raw + ']\n');
  expect(request.mock.calls.every(([url]) => requestUrl(url).search.includes('pageIndex=50&pageSize=20'))).toBe(true);
});

it('includes the displayed calculated outputs and keeps their source digits in CSV', async () => {
  const field = { id: 'c1', kind: 'formula', name: 'observed', expression: '@proof.ns / 1' };
  const query = {
    ...options.query,
    query: 'service:export-control',
    searchSyntax: 'structured-v2' as const,
    logCalculatedV2: JSON.stringify({ version: 2, nextFieldSeq: 2, fields: [field] })
  };
  const { parameters, operation } = buildCalculatedPageRequest({
    ...query,
    start: options.window.from,
    end: options.window.to,
    pageIndex: 50
  });
  const data = {
    version: 2,
    window: { start: options.window.from, end: options.window.to },
    executed: {
      parameters,
      operation,
      calculatedFields: { version: 2, fields: [{ ...field, outputs: [{ name: 'observed', type: 'number' }] }] }
    },
    result: { kind: 'page', totalElements: 1001, rows: [{ log: row(1000), derived: { observed: 0 } }] }
  };
  const source = JSON.stringify({ code: 0, data }).replace('"observed":0', '"observed":1.796552801790701E18');
  request.mockReset().mockResolvedValueOnce(new Response(source));
  const out = await recordDownload({ ...options, query }, 'current', 'csv', new AbortController().signal);
  const [header, record] = (await out.data.text()).split('\r\n');
  expect(header).toMatch(/,"#observed"$/u);
  expect(record).toMatch(/,"'1\.796552801790701E18"$/u);
});
