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

import { expect, it, vi, beforeEach } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import { buildLogPatternSamplePath, loadLogPatternSample } from './explore-log-patterns-api';
import type { LogExploreQuery } from '../model/explore-query';

const query: LogExploreQuery = {
  signal: 'logs',
  timeRange: 'last-30m',
  serviceName: 'checkout',
  environment: 'demo',
  query: 'payment',
  searchSyntax: 'structured-v1',
  severityCategory: 'ERROR',
  logAggregation: 'patterns'
};

it('samples the applied search with exact scope, window and newest ordering', () => {
  const path = buildLogPatternSamplePath(query, { from: 1000, to: 2000 });
  const url = new URL(path, 'http://local');
  expect(url.pathname).toBe('/api/logs/list');
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    serviceName: 'checkout',
    environment: 'demo',
    search: 'payment',
    searchSyntax: 'structured-v1',
    severityCategory: 'ERROR',
    start: '1000',
    end: '2000',
    sort: 'newest',
    pageIndex: '0',
    pageSize: '1000'
  });
});

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn() }));
beforeEach(() => vi.mocked(apiMessageGet).mockReset());
const samplePath = buildLogPatternSamplePath(query, { from: 1000, to: 2000 });
function serve(
  total: number,
  change?: (index: number, page: { totalElements: number; content: ReturnType<typeof sampleRow>[] }) => void
) {
  vi.mocked(apiMessageGet).mockImplementation(path => {
    const url = new URL(String(path), 'http://local'),
      index = Number(url.searchParams.get('pageIndex'));
    const page = {
      pageIndex: index,
      pageSize: 1000,
      totalElements: total,
      content: Array.from({ length: Math.min(1000, total - index * 1000) }, (_, i) =>
        sampleRow(total - index * 1000 - i)
      )
    };
    change?.(index, page);
    return Promise.resolve(page);
  });
}
function sampleRow(index: number) {
  return {
    logRecordUid: 'order-' + index,
    timeUnixNano: String(1000000 + index),
    observedTimeUnixNano: null,
    severityNumber: 9,
    severityText: null,
    body: 'order ' + index,
    attributes: null,
    droppedAttributesCount: null,
    traceId: null,
    spanId: null,
    traceFlags: null,
    resource: null,
    resourceSchemaUrl: null,
    instrumentationScope: null,
    scopeSchemaUrl: null
  };
}
it.each([0, 1000, 1001, 10004])('reads the newest bounded population with exact scope (%i)', async total => {
  serve(total);
  const signal = new AbortController().signal;
  const result = await loadLogPatternSample(samplePath, signal);
  expect(result.content.length).toBe(Math.min(10000, total));
  expect(result.totalElements).toBe(total);
  const expected = new URL(samplePath, 'http://local');
  vi.mocked(apiMessageGet).mock.calls.forEach(([path, options], i) => {
    expected.searchParams.set('pageIndex', String(i));
    expect(path).toBe(expected.pathname + expected.search);
    expect(options?.signal).toBe(signal);
  });
  expect(apiMessageGet).toHaveBeenCalledTimes(Math.max(1, Math.ceil(result.content.length / 1000)));
});
it.each(['total', 'short', 'overlap', 'lateDuplicate', 'reversed'])(
  'rejects an inconsistent %s page instead of publishing partial frequencies',
  async kind => {
    serve(1002, (i, p) => {
      if (i === 1) {
        if (kind === 'total') p.totalElements++;
        if (kind === 'short') p.content.pop();
        if (kind === 'overlap') p.content[0] = sampleRow(3);
        if (kind === 'lateDuplicate') p.content[1] = sampleRow(1000);
        if (kind === 'reversed') p.content.reverse();
      }
    });
    await expect(loadLogPatternSample(samplePath, new AbortController().signal)).rejects.toThrow();
  }
);
it('retains the one-page field calculation budget', async () => {
  serve(2100);
  const page = await loadLogPatternSample(samplePath, new AbortController().signal, 'calculated');
  expect(page.content.length).toBe(1000);
  expect(apiMessageGet).toHaveBeenCalledTimes(1);
});

it('stops sampling when the active query is cancelled', async () => {
  const abort = new AbortController();
  serve(3000, i => {
    if (i === 0) abort.abort();
  });
  await expect(loadLogPatternSample(samplePath, abort.signal)).rejects.toThrow();
  expect(apiMessageGet).toHaveBeenCalledTimes(1);
});

it('retains separate records with a repeated UID at different times', async () => {
  serve(1001, (index, page) => {
    if (index === 1) page.content[0]!.logRecordUid = 'order-2';
  });
  const sample = await loadLogPatternSample(samplePath, new AbortController().signal);
  expect(sample.content.slice(-2).map(row => [row.logRecordUid, row.timeUnixNano])).toEqual([
    ['order-2', '1000002'],
    ['order-2', '1000001']
  ]);
});
it.each([
  ['order-1', true],
  ['order-2', false],
  ['order-3', false]
] as const)('checks the native UID order at an equal timestamp (%s)', async (uid, valid) => {
  serve(1001, (index, page) => {
    if (index === 1) page.content[0] = { ...sampleRow(2), logRecordUid: uid };
  });
  const read = loadLogPatternSample(samplePath, new AbortController().signal);
  if (valid) expect((await read).content).toHaveLength(1001);
  else await expect(read).rejects.toThrow();
});

it('pins a preset handoff to the exact window that produced the displayed list', () => {
  const preset = { ...query, windowMode: 'preset' as const, collectorId: 'collector', serviceNamespace: 'orders' };
  const path = new URL(buildLogPatternSamplePath(preset, { from: 1000, to: 2000 }), 'http://local');
  expect(Object.fromEntries(path.searchParams)).toMatchObject({ start: '1000', end: '2000', collectorId: 'collector' });
});

it('stops before paging if the authorized population has changed', async () => {
  serve(1001);
  await expect(loadLogPatternSample(samplePath, new AbortController().signal, 'patterns', 1000)).rejects.toThrow();
  expect(apiMessageGet).toHaveBeenCalledTimes(1);
});
