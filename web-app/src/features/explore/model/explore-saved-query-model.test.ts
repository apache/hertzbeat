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

import { describe, expect, it } from 'vitest';

import { buildSignalApiPath } from '../api/explore-api';
import { buildExplorePath, parseExploreQuery, presetTimeRangePatch, mergeExploreQuery } from './explore-model';
import { buildSavedQueryPayload, readSavedQuery, type SavedQueryRecord } from './explore-saved-query-model';
import { savedQueryConditions } from './explore-saved-query-model';
import type { ExploreQuery } from './explore-query';

const identity = { serviceName: 'checkout', serviceNamespace: 'payments', environment: 'test', instance: 'java-1' };
const record = (signal: SavedQueryRecord['signal'], route: string, payload?: string): SavedQueryRecord => ({
  signal,
  viewKey: 'test-view',
  label: 'Saved query',
  route,
  ...(payload ? { payload } : {})
});

describe('saved query persistence contract', () => {
  it('preserves the Trace ID list filter and rejects malformed saved IDs', () => {
    const traceSearchId = '0123456789abcdef0123456789abcdef';
    const query = parseExploreQuery(new URLSearchParams(`signal=traces&traceSearchId=${traceSearchId}`));
    const saved = buildSavedQueryPayload(query, 'filtered', 'Filtered', '');
    expect(readSavedQuery(saved)).toMatchObject({ kind: 'ready', query: { traceSearchId } });
    const invalid = parseExploreQuery(new URLSearchParams('signal=traces&traceSearchId=bad'));
    expect(() => buildSavedQueryPayload(invalid, 'invalid', 'Invalid', '')).toThrow();
  });

  it.each(['', '   ', '{', '{"createdAt":42}', '{"version":8}', '{"version":1}'])(
    'never interprets a damaged payload as a bare successful route (%s)',
    payload => {
      const saved = { ...record('logs', '/explore?signal=logs&query=checkout'), payload };
      expect(readSavedQuery(saved).kind).toBe('unavailable');
    }
  );
  it('retains invalid category input for rejection rather than silently removing its filter', () => {
    const query = parseExploreQuery(new URLSearchParams('signal=logs&severityCategory=NOT_A_CATEGORY'));
    expect(query).toMatchObject({ severityCategory: 'NOT_A_CATEGORY' });
    expect(new URL(buildSignalApiPath(query, 10_000_000), 'http://local').searchParams.get('severityCategory')).toBe(
      'NOT_A_CATEGORY'
    );
    expect(() => buildSavedQueryPayload(query, 'invalid', 'Invalid category', '')).toThrow(
      'Invalid saved query conditions'
    );
  });
  it('round trips canonical severity category search independently from original severity text', () => {
    const query = parseExploreQuery(new URLSearchParams('signal=logs&severityCategory=ERROR&severityText=SEVERE'));
    expect(query).toMatchObject({
      query: 'status:"ERROR"',
      searchSyntax: 'structured-v1',
      severityCategory: undefined,
      severityText: 'SEVERE'
    });
    const saved = buildSavedQueryPayload(query, 'category', 'Errors', '');
    expect(readSavedQuery(saved)).toMatchObject({
      kind: 'ready',
      query: {
        query: 'status:"ERROR"',
        searchSyntax: 'structured-v1',
        severityCategory: undefined,
        severityText: 'SEVERE'
      }
    });
    const params = new URL(buildSignalApiPath(query, 10_000_000), 'http://local').searchParams;
    expect(params.get('severityCategory')).toBeNull();
    expect(params.get('search')).toBe('status:"ERROR"');
    expect(params.get('searchSyntax')).toBe('structured-v1');
    const reopened = readSavedQuery(saved);
    if (reopened.kind !== 'ready') throw new Error('Expected restored query');
    expect(buildSignalApiPath(reopened.query, 10_000_000)).toBe(buildSignalApiPath(query, 10_000_000));
    expect(params.get('severityText')).toBe('SEVERE');
  });
  it('rejects a valid query whose serialized UTF-8 payload exceeds the shared storage bound', () => {
    const query = { signal: 'logs', timeRange: 'last-30m', query: 'é'.repeat(40_000) } as const;
    expect(JSON.stringify({ version: 1, query }).length).toBeLessThan(65_535);
    expect(() => buildSavedQueryPayload(query, 'bytes', 'Byte bound', '')).toThrow('Saved query is too long');
  });

  it.each(['x', 'é'])('preserves an exact 65,535-byte %s payload and rejects one more byte', character => {
    const query = { signal: 'logs', timeRange: 'last-30m', query: 'x'.repeat(8192) } as const;
    const bytes = (value: string) => new TextEncoder().encode(value).length;
    const overhead = bytes(JSON.stringify({ version: 1, query: savedQueryConditions(query) })) - 8192;
    const remaining = 65_535 - overhead;
    const exact = character.repeat(Math.floor(remaining / bytes(character))) + 'x'.repeat(remaining % bytes(character));
    const request = buildSavedQueryPayload({ ...query, query: exact }, 'bytes', 'Byte bound', '');
    expect(bytes(request.payload!)).toBe(65_535);
    expect(readSavedQuery(request)).toMatchObject({ kind: 'ready', query: { query: exact } });
    expect(() => buildSavedQueryPayload({ ...query, query: exact + 'x' }, 'bytes', 'Byte bound', '')).toThrow(
      'Saved query is too long'
    );
  });

  it('matches the backend description trimming before verifying the persisted response', () => {
    expect(
      buildSavedQueryPayload({ signal: 'logs', timeRange: 'last-30m' }, 'trimmed', ' Name ', ' Details ').description
    ).toBe('Details');
  });
  it.each(['metrics', 'logs', 'traces'] as const)(
    'retains a relative %s query through the real transport boundary',
    signal => {
      const query = parseExploreQuery(
        new URLSearchParams({ signal, timeRange: 'last-1h', ...identity, query: 'checkout' })
      );
      const request = buildSavedQueryPayload(query, 'view-1', 'Checkout', 'Shared query');
      const restored = readSavedQuery(request);
      expect(restored.kind).toBe('ready');
      if (restored.kind !== 'ready') return;
      expect(restored.query).toEqual(query);
      expect(new URL(buildSignalApiPath(restored.query, 10_000_000), 'http://local').searchParams.get('start')).toBe(
        '6400000'
      );
      expect(new URL(buildSignalApiPath(restored.query, 20_000_000), 'http://local').searchParams.get('start')).toBe(
        '16400000'
      );
      expect(request.route).toBe(`/explore?signal=${signal}`);
    }
  );

  it('preserves explicit relative entity scope without converting it to a frozen investigation', () => {
    const exact = parseExploreQuery(
      new URLSearchParams('signal=traces&entityId=7&start=1000000&end=1060000&timeZone=UTC')
    );
    const preset = mergeExploreQuery(exact, presetTimeRangePatch(exact, 'last-1h'));
    const restored = readSavedQuery(buildSavedQueryPayload(preset, 'relative-entity', 'Entity', ''));
    expect(restored.kind).toBe('ready');
    if (restored.kind !== 'ready') return;
    const reopened = parseExploreQuery(new URL(buildExplorePath(restored.query), 'http://local').searchParams);
    expect(buildSignalApiPath(reopened, 10_000_000)).toContain('entityId=7');
    expect(buildSignalApiPath(reopened, 10_000_000)).toContain('start=6400000&end=10000000');
  });

  it.each([
    [
      'logs',
      '/explore?signal=logs&query=timeout&severityText=ERROR&timeRange=last-1h',
      { query: 'timeout', severityText: 'ERROR' }
    ],
    [
      'traces',
      '/explore?signal=traces&query=GET+%2Ffailure&errorOnly=true&timeRange=last-1h',
      { query: 'GET /failure', errorOnly: true }
    ],
    [
      'metrics',
      '/explore?signal=metrics&query=jvm.memory.used&metricFilter=region%3Dtest&timeRange=last-1h',
      { query: 'jvm.memory.used', metricFilter: 'region=test' }
    ]
  ] as const)('reads the complete %s query from a direct Explore route', (signal, route, expected) => {
    const original = { ...record(signal, route), querySnapshot: route };
    const result = readSavedQuery(original);
    expect(result).toMatchObject({
      kind: 'ready',
      query: signal === 'logs' ? { ...expected, query: '"timeout"', searchSyntax: 'structured-v1' } : expected
    });
    expect(original.route).toBe(route);
  });

  it.each([
    '/explore?signal=logs&query=timeout&groupBy=severityText',
    '/explore?signal=logs&query=timeout&search=different',
    '/explore?signal=logs&query=timeout&signal=logs',
    '/explore?query=timeout',
    '/explore?signal=logs&query=timeout&query=other',
    '/explore?signal=logs&start=broken&end=broken',
    '/explore?signal=logs&timeRange=last-7d'
  ])('rejects an unrepresentable Explore route: %s', route => {
    const original = record('logs', route);
    expect(readSavedQuery(original).kind).toBe('unavailable');
    expect(original.route).toBe(route);
  });

  it('never recovers an invalid or future payload using a broader route or snapshot', () => {
    for (const payload of [
      '{broken',
      JSON.stringify({ createdAt: 1234 }),
      '{"version":2,"query":{}}',
      '{"version":1,"query":{"signal":"logs","timeRange":"last-1h","futureFilter":"secret"}}'
    ]) {
      expect(readSavedQuery(record('logs', '/explore?signal=logs', payload)).kind).toBe('unavailable');
    }
  });

  it.each([
    '/explore?signal=logs&savedView=retired-inventory',
    '/explore?signal=logs&range=last-1h&savedView=retired-inventory',
    '/explore?signal=logs&page=2&savedView=retired-inventory'
  ])('keeps an unresolved saved-view reference inspectable without running the default log query: %s', route => {
    const original = record('logs', route);
    expect(readSavedQuery(original)).toEqual({ kind: 'unavailable', reason: 'invalidQuery' });
    expect(original.route).toBe(route);
  });

  it('accepts a canonical route with its own log filters and a saved-view label', () => {
    const route = '/explore?signal=logs&query=shipment&serviceNamespace=archive&savedView=inventory';
    const result = readSavedQuery(record('logs', route));
    expect(result).toMatchObject({
      kind: 'ready',
      query: { query: '"shipment"', serviceNamespace: 'archive' }
    });
    if (result.kind === 'ready') expect(result.query.savedView).toBeUndefined();
  });

  it.each([
    ['traces', '/explore?signal=traces&sort=newest&errorOnly=false'],
    ['logs', '/explore?signal=logs&mode=history&hideInternal=false&hideNoise=false'],
    ['metrics', '/explore?signal=metrics&query=cpu&temporalAggregation=raw']
  ] as const)('converts supported explicit defaults for %s', (signal, route) => {
    expect(readSavedQuery(record(signal, route)).kind).toBe('ready');
  });

  it.each([
    ['metrics', '/ingestion/otlp/metrics?query=cpu'],
    ['metrics', '/metrics/manage?query=cpu'],
    ['traces', '/trace/manage?operationName=GET'],
    ['logs', '/log/manage?search=timeout'],
    ['logs', '/explore?signal=logs&search=timeout'],
    ['metrics', '/explore?signal=metrics&filter=cpu']
  ] as const)('rejects page aliases in a persisted %s route %s', (signal, route) => {
    expect(readSavedQuery(record(signal, route)).kind).toBe('unavailable');
  });

  it('rejects a V1 exact window with a refresh field that normalization would silently discard', () => {
    const payload = JSON.stringify({
      version: 1,
      query: {
        signal: 'metrics',
        timeRange: 'last-30m',
        query: 'cpu',
        start: 1000000,
        end: 1060000,
        timeZone: 'UTC',
        autoRefreshMs: 30000
      }
    });
    expect(readSavedQuery(record('metrics', '/explore?signal=metrics', payload)).kind).toBe('unavailable');
  });

  it.each([
    {
      signal: 'metrics',
      operationName: 'GET /checkout',
      metricFilter: 'region=test',
      groupBy: 'host',
      aggregation: 'avg',
      temporalAggregation: 'rate',
      step: '60',
      autoRefreshMs: 30000,
      windowMode: 'preset'
    },
    {
      signal: 'logs',
      traceId: '1234567890abcdef1234567890abcdef',
      spanId: '1234567890abcdef',
      logRecordUid: 'record-1',
      severityText: 'ERROR',
      resourceFilter: 'region=test',
      attributeFilter: 'http.method=GET',
      hideInternal: true,
      hideNoise: true,
      start: 1750000000000,
      end: 1750000060000,
      timeZone: 'UTC'
    },
    {
      signal: 'traces',
      traceId: '1234567890abcdef1234567890abcdef',
      spanId: '1234567890abcdef',
      errorOnly: true,
      sort: 'duration_desc',
      resourceFilter: 'region=test',
      attributeFilter: 'http.method=GET',
      spanScope: 'root',
      hideInternal: true,
      minDurationMs: 0,
      maxDurationMs: 300,
      start: 1750000000000,
      end: 1750000060000,
      timeZone: 'UTC'
    }
  ] as const)(
    'round-trips all supported $signal conditions without sharing navigation or result position',
    signalFields => {
      const query = {
        timeRange: 'last-1h',
        ...identity,
        entityId: '7',
        monitorId: '3',
        intakeProfileId: 'java',
        collectorId: 'collector',
        endpoint: '/checkout',
        query: 'request',
        ...signalFields,
        savedView: 'old',
        pageIndex: 2
      } as ExploreQuery;
      const request = buildSavedQueryPayload(query, 'complete', 'Complete', '');
      const restored = readSavedQuery(request);
      expect(restored).toMatchObject({ kind: 'ready', query: savedQueryConditions(query) });
      const data = JSON.parse(request.payload!) as { query: Record<string, unknown> };
      expect(data.query).not.toHaveProperty('savedView');
      expect(data.query).not.toHaveProperty('pageIndex');
      if (restored.kind === 'ready') {
        const before = new URL(buildSignalApiPath(savedQueryConditions(query), 1750100000000), 'https://local')
          .searchParams;
        const after = new URL(buildSignalApiPath(restored.query, 1750100000000), 'https://local').searchParams;
        expect([...after]).toEqual([...before]);
      }
    }
  );

  it.each([
    { entityId: '7', windowMode: 'preset', start: 1000 },
    { entityId: '7', windowMode: 'preset', collectorId: 'partial' },
    { monitorId: '3', windowMode: 'preset' },
    { entityId: '7', monitorId: '3', windowMode: 'preset' },
    { entityId: '7' }
  ])('does not use saved-view identity to allow incomplete context: %o', partial => {
    const payload = JSON.stringify({ version: 1, query: { signal: 'metrics', timeRange: 'last-30m', ...partial } });
    expect(readSavedQuery(record('metrics', '/explore?signal=metrics', payload)).kind).toBe('unavailable');
  });
});
