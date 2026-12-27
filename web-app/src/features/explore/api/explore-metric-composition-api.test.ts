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

import { expect, it, vi } from 'vitest';
import { compositionSeries, metricLegendNames } from '@/platform/perses';
import { ApiMessageError } from '@/core/http/api-message';
import { classifyExploreSignalError } from './explore-signal-api-model';
import { loadMetricComposition } from './explore-metric-composition-api';
import type { MetricExploreQuery } from '../model/explore-query';
import type { MetricConsole } from '../model/explore-signal-contract';
const metricPlan = JSON.stringify({
  version: 1,
  queries: [
    { refId: 'a', metric: 'cpu' },
    { refId: 'b', metric: 'memory' }
  ],
  formulas: [{ id: 'f1', expression: 'a/b' }]
});
const evidence: MetricConsole = {
  context: null,
  query: 'cpu',
  datasource: 'greptime',
  queryMode: 'metric',
  results: {
    refId: 'a',
    status: 200,
    msg: null,
    frames: [
      {
        schema: { labels: { host: 'one' }, fields: [{ name: 'value', type: 'number', unit: null }], meta: null },
        data: [[1000, 4]]
      }
    ]
  },
  stats: null,
  emptyStateReason: null,
  errorMessage: null
};
it('requires the requested reference join and its revision on each grouped source', async () => {
  const referenceJoin = { table: 'stations', type: 'left' as const, field: 'host', column: 'id', columns: ['city'] };
  const join = { refId: 'a', metric: 'height', groupBy: 'host', referenceJoin };
  const query = {
    signal: 'metrics' as const,
    timeRange: 'last-30m' as const,
    metricPlan: JSON.stringify({ version: 1, queries: [join], formulas: [] })
  };
  const revision = '4394943f-0cf9-41cb-b2c0-9d5df921ebb4';
  const context = {
    entityId: null,
    entityType: null,
    entityName: null,
    serviceName: null,
    serviceNamespace: null,
    environment: null,
    operationName: null,
    start: 1000,
    end: 2000,
    referenceJoin,
    referenceRevision: revision
  };
  const loader = vi.fn<(q: MetricExploreQuery) => Promise<MetricConsole>>();
  const read = () => loadMetricComposition(query, { from: 1000, to: 2000 }, loader);
  for (const response of [
    evidence,
    { ...evidence, context: { ...context, referenceRevision: undefined } },
    { ...evidence, context: { ...context, referenceJoin: { ...referenceJoin, table: 'other' } } }
  ]) {
    loader.mockResolvedValue(response);
    expect((await read()).composition?.sources[0]?.state).toBe('contract_error');
  }
  loader.mockResolvedValue({ ...evidence, context });
  expect((await read()).composition?.sources[0]).toMatchObject({
    state: 'ready',
    provenance: { query: evidence.query, referenceTable: { name: 'stations', revision } }
  });
  expect(loader.mock.calls.every(([input]) => input.referenceJoin?.table === 'stations')).toBe(true);
});
it('preserves the selected telemetry per source and rejects a native response to a combined query', async () => {
  const plan = {
    version: 1,
    queries: [
      { refId: 'a', metric: 'system_load_15', autoWeight: true, semantic_mode: 'combined' },
      { refId: 'b', metric: 'system_load_15' }
    ],
    formulas: []
  };
  const loader = vi.fn<(query: MetricExploreQuery) => Promise<MetricConsole>>().mockResolvedValue(evidence);
  const result = await loadMetricComposition(
    { signal: 'metrics', timeRange: 'last-30m', metricPlan: JSON.stringify(plan) },
    { from: 1000, to: 2000 },
    loader
  );
  expect(loader.mock.calls.map(([q]) => [q.semantic_mode, q.temporalAggregation])).toEqual([
    ['combined', undefined],
    [undefined, undefined]
  ]);
  expect(result.composition?.sources.map(source => source.state)).toEqual(['contract_error', 'ready']);
});
it('can clamp a Greptime frame containing only reported NaNs without populating an empty frame', async () => {
  const read = (data: unknown[][]) =>
    loadMetricComposition(
      {
        signal: 'metrics',
        timeRange: 'last-30m',
        metricPlan: JSON.stringify({
          version: 1,
          queries: [{ refId: 'a', metric: 'cpu' }],
          formulas: [{ id: 'f1', expression: 'clamp_max(a, -4)' }]
        })
      },
      { from: 1000, to: 2000 },
      vi.fn().mockResolvedValue({
        ...evidence,
        datasource: 'Greptime-promql',
        results: { ...evidence.results, frames: [{ ...evidence.results?.frames?.[0], data }] }
      })
    );
  expect((await read([[1000, 'NaN']])).composition?.formulas[0]).toMatchObject({
    state: 'ready',
    series: [{ points: [[1000, -4]] }]
  });
  expect((await read([])).composition?.formulas[0]?.series).toEqual([]);
  const mixed = await read([
    [1000, 'NaN'],
    [2000, null]
  ]);
  expect(mixed.composition?.formulas[0]?.series).toEqual([]);
  expect(mixed.composition?.sources[0]?.state).toBe('contract_error');
});
it('captures one window and protected scope for all sources while retaining partial failure', async () => {
  const loader = vi
    .fn<(query: MetricExploreQuery, signal?: AbortSignal) => Promise<MetricConsole>>()
    .mockResolvedValueOnce(evidence)
    .mockRejectedValueOnce(new Error('Unavailable'));
  const abort = new AbortController();
  const result = await loadMetricComposition(
    { signal: 'metrics', timeRange: 'last-30m', serviceName: 'checkout', metricPlan },
    { from: 1000, to: 2000 },
    loader,
    abort.signal
  );
  expect(loader.mock.calls.map(([query]) => [query.start, query.end, query.serviceName, query.query])).toEqual([
    [1000, 2000, 'checkout', 'cpu'],
    [1000, 2000, 'checkout', 'memory']
  ]);
  expect(loader.mock.calls.every(([, signal]) => signal === abort.signal)).toBe(true);
  expect(result.composition?.sources.map(source => source.state)).toEqual(['ready', 'error']);
  expect(result.composition?.formulas[0]?.reason).toBe('source');
});
it('aborted generations cannot return completed evidence even when transport ignores abort', async () => {
  const abort = new AbortController();
  abort.abort();
  await expect(
    loadMetricComposition(
      { signal: 'metrics', timeRange: 'last-30m', metricPlan },
      { from: 1000, to: 2000 },
      vi.fn().mockResolvedValue(evidence),
      abort.signal
    )
  ).rejects.toThrow();
});
it('does not execute invalid plans or fall back to a scalar query', async () => {
  const loader = vi.fn();
  await expect(
    loadMetricComposition(
      { signal: 'metrics', timeRange: 'last-30m', query: 'cpu', metricPlan: '{broken' },
      { from: 1000, to: 2000 },
      loader
    )
  ).rejects.toThrow();
  expect(loader).not.toHaveBeenCalled();
});

it.each([
  '{broken',
  JSON.stringify({ version: 1, queries: [{ refId: 'a', metric: 'cpu', step: 'bad' }], formulas: [] })
])('identifies an invalid composition as input before making a request (%s)', async value => {
  const loader = vi.fn();
  const attempt = loadMetricComposition(
    { signal: 'metrics', timeRange: 'last-30m', query: 'cpu', metricPlan: value },
    { from: 1000, to: 2000 },
    loader
  );
  await expect(attempt.catch(classifyExploreSignalError)).resolves.toBe('invalid_query');
  expect(loader).not.toHaveBeenCalled();
});

it('isolates typed invalid queries from transport failures', async () => {
  const loader = vi
    .fn()
    .mockRejectedValueOnce(new ApiMessageError('observability_query_context_invalid', { status: 400 }))
    .mockRejectedValueOnce(new ApiMessageError('Gateway unavailable', { status: 503 }));
  const result = await loadMetricComposition(
    { signal: 'metrics', timeRange: 'last-30m', metricPlan },
    { from: 1000, to: 2000 },
    loader
  );
  expect(result.composition?.sources.map(source => source.state)).toEqual(['invalid_query', 'error']);
});
it.each([
  [403, 'permission', false],
  [429, 'overloaded', true]
] as const)('preserves HTTP %s beside a successful sibling', async (status, kind, retryable) => {
  const result = await loadMetricComposition(
    { signal: 'metrics', timeRange: 'last-30m', metricPlan },
    { from: 1000, to: 2000 },
    vi.fn().mockResolvedValueOnce(evidence).mockRejectedValueOnce(new ApiMessageError('Private detail', { status }))
  );
  expect(result.composition?.sources[0]).toMatchObject({ state: 'ready' });
  expect(result.composition?.sources[1]).toMatchObject({ state: 'error', failure: { kind, retryable }, series: [] });
  expect(result.composition?.formulas[0]).toMatchObject({ state: 'unavailable', reason: 'source' });
});
it('does not publish cancellation as a failed source after requests start', async () => {
  const abort = new AbortController();
  await expect(
    loadMetricComposition(
      { signal: 'metrics', timeRange: 'last-30m', metricPlan },
      { from: 1000, to: 2000 },
      () => {
        abort.abort();
        return Promise.reject(new ApiMessageError('Cancelled', { status: 429 }));
      },
      abort.signal
    )
  ).rejects.toMatchObject({ name: 'AbortError' });
});

it('loads a shifted Explore source from the historical window and aligns its returned point', async () => {
  const shiftedPlan = JSON.stringify({
    version: 1,
    queries: [{ refId: 'a', metric: 'cpu', timeShiftSeconds: 3600 }],
    formulas: []
  });
  const loader = vi.fn().mockResolvedValue({
    ...evidence,
    context: { start: 3_600_000, end: 3_601_000 },
    results: { ...evidence.results, frames: [{ ...evidence.results?.frames?.[0], data: [[3_600_000, 4]] }] }
  });
  const result = await loadMetricComposition(
    { signal: 'metrics', timeRange: 'last-30m', serviceName: 'checkout', metricPlan: shiftedPlan },
    { from: 7_200_000, to: 7_201_000 },
    loader
  );
  expect(loader).toHaveBeenCalledWith(
    expect.objectContaining({
      serviceName: 'checkout',
      start: 3_600_000,
      end: 3_601_000,
      query: 'cpu'
    }),
    undefined
  );
  expect(result.composition?.sources[0]).toMatchObject({
    state: 'ready',
    series: [{ points: [[7_200_000, 4]] }]
  });
});

it('does not query outside the valid epoch for a shifted source', async () => {
  const loader = vi.fn();
  const result = await loadMetricComposition(
    {
      signal: 'metrics',
      timeRange: 'last-30m',
      metricPlan: JSON.stringify({
        version: 1,
        queries: [{ refId: 'a', metric: 'cpu', timeShiftSeconds: 3600 }],
        formulas: []
      })
    },
    { from: 1000, to: 2000 },
    loader
  );
  expect(loader).not.toHaveBeenCalled();
  expect(result.composition?.sources[0]).toMatchObject({ state: 'invalid_query', series: [] });
});

it('sends a planned rollup through the Explore scalar loader without widening scope', async () => {
  const loader = vi.fn().mockResolvedValue(evidence);
  await loadMetricComposition(
    {
      signal: 'metrics',
      timeRange: 'last-30m',
      serviceName: 'checkout',
      metricPlan: JSON.stringify({
        version: 1,
        queries: [{ refId: 'a', metric: 'cpu', rollup: { aggregation: 'avg', intervalSeconds: 300 } }],
        formulas: []
      })
    },
    { from: 1000, to: 2000 },
    loader
  );
  expect(loader).toHaveBeenCalledWith(
    expect.objectContaining({
      serviceName: 'checkout',
      temporalAggregation: 'rollup_avg_300',
      step: '300'
    }),
    undefined
  );
});

it('sends both nested time stages with the outer resolution and unchanged service scope', async () => {
  const loader = vi.fn().mockResolvedValue(evidence);
  await loadMetricComposition(
    {
      signal: 'metrics',
      timeRange: 'last-30m',
      serviceName: 'checkout',
      metricPlan: JSON.stringify({
        version: 1,
        queries: [
          {
            refId: 'a',
            metric: 'cpu',
            rollup: { aggregation: 'avg', intervalSeconds: 300 },
            nestedRollup: { aggregation: 'max', intervalSeconds: 1800 },
            step: '1800'
          }
        ],
        formulas: []
      })
    },
    { from: 1000, to: 2000 },
    loader
  );
  expect(loader).toHaveBeenCalledWith(
    expect.objectContaining({
      serviceName: 'checkout',
      temporalAggregation: 'nested_max_1800_after_avg_300',
      step: '1800'
    }),
    undefined
  );
});

it('keeps response expressions and legend aliases for separately scoped samples of the same metric', async () => {
  const plan = {
    version: 1,
    queries: [
      { refId: 'a', metric: 'queue', metricFilter: 'service_name="orders"', alias: 'Checkout orders' },
      { refId: 'b', metric: 'queue', metricFilter: 'service_name="cart"', alias: 'Customer cart' }
    ],
    formulas: [{ id: 'f1', expression: 'a + b', alias: 'Total queue' }]
  };
  const read = (query: MetricExploreQuery) =>
    Promise.resolve({ ...evidence, query: `sum(queue{${query.metricFilter}})` });
  const result = await loadMetricComposition(
    { signal: 'metrics', timeRange: 'last-30m', metricPlan: JSON.stringify(plan) },
    { from: 1000, to: 2000 },
    read
  );
  const series = compositionSeries(result.composition!);
  expect(metricLegendNames(series)).toEqual(['A · Checkout orders', 'B · Customer cart', 'F1 · Total queue']);
  expect(series[2]?.points).toEqual([[1000, 8]]);
  expect(result.query).toContain('sum(queue{service_name="orders"})');
  expect(result.query).toContain('sum(queue{service_name="cart"})');
  expect(result.query).toContain('a + b');
  expect(result.query).not.toContain('"version"');
});

it('reads value-first native calendar frames once when calculating throughput', async () => {
  const from = Date.UTC(2026, 10, 1, 4),
    next = from + 90_000_000,
    to = next + 86_400_000;
  const plan = {
    version: 1,
    queries: [
      {
        refId: 'a',
        metric: 'traffic',
        rollupPlan: {
          mode: 'calendar',
          unit: 'day',
          timeZone: 'America/New_York',
          alignment: '00:00',
          aggregation: 'sum'
        }
      }
    ],
    formulas: [{ id: 'f1', expression: 'throughput(a)' }]
  };
  const console: MetricConsole = {
    ...evidence,
    datasource: 'greptime-sql',
    queryMode: 'rollup',
    results: {
      ...evidence.results!,
      frames: [
        {
          schema: {
            labels: {},
            fields: [
              { name: 'traffic', type: 'number', unit: 'By' },
              { name: '__ts__', type: 'time', unit: null }
            ],
            meta: { bucketEdges: [from, next, to].join(',') }
          },
          data: [
            [90000, from],
            [172800, next]
          ]
        }
      ]
    }
  };
  const result = await loadMetricComposition(
    { signal: 'metrics', timeRange: 'last-30m', metricPlan: JSON.stringify(plan) },
    { from, to: to - 1 },
    () => Promise.resolve(console)
  );
  expect(result.composition?.formulas[0]?.series[0]).toMatchObject({
    unit: 'By/s',
    points: [
      [from, 1],
      [next, 2]
    ]
  });
});

it('keeps an incomplete ranked matrix unavailable while its ordinary source stays readable', async () => {
  const result = await loadMetricComposition(
    {
      signal: 'metrics',
      timeRange: 'last-30m',
      metricPlan: JSON.stringify({
        version: 1,
        queries: [{ refId: 'a', metric: 'cpu' }],
        formulas: [{ id: 'f1', expression: 'top5_max(a)' }]
      })
    },
    { from: 1000, to: 2000 },
    query =>
      Promise.resolve(
        query.seriesRank
          ? {
              ...evidence,
              context: {
                entityId: null,
                entityType: null,
                entityName: null,
                serviceName: null,
                serviceNamespace: null,
                environment: null,
                operationName: null,
                start: 1000,
                end: 2000
              },
              queryMode: 'rank',
              datasource: 'Greptime-promql',
              stats: { totalSeries: 2, nonEmptySeries: 2, latestObservedAt: 1000 }
            }
          : evidence
      )
  );
  expect(result.composition?.sources[0]?.state).toBe('ready');
  expect(result.composition?.formulas[0]).toMatchObject({ state: 'unavailable', reason: 'population', series: [] });
});
