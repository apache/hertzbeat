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

import { expect, it } from 'vitest';
import { parseMetricResponse } from '../datasource/hertzbeat-query-schema';
import { metricSourceOutcome } from '../datasource/hertzbeat-metric-composition';
import { parseQueryFormula } from '@/shared/query-context/query-formula';
import type { MetricSourceResult } from './metric-composition';
import { evaluateMetricComposition } from './metric-evaluation';
import { parseMetricFormula } from './metric-formula';
import { validateMetricPlan } from './metric-plan';

type Point = [number, number | null];
function source(refId: string, groups: Record<string, Point[]>, unit = 'By/s'): MetricSourceResult {
  return {
    refId,
    state: 'ready',
    series: Object.entries(groups).map(([host, points]) => ({
      key: host,
      name: refId,
      labels: { host },
      unit,
      points,
      allowsGaps: true
    }))
  };
}
function run(expression: string, ...inputs: MetricSourceResult[]) {
  return evaluateMetricComposition(
    {
      version: 1,
      queries: inputs.map(({ refId }) => ({ refId, metric: 'level', groupBy: 'host' })),
      formulas: [{ id: 'f1', expression }]
    },
    inputs
  )[0]!;
}

it('accumulates consecutive pairs in seconds within each visible label series', () => {
  const a = source('a', {
    east: [
      [6500, 2],
      [1000, 4],
      [2500, 8],
      [4000, null],
      [7000, -2],
      [9000, -2]
    ],
    west: [
      [1000, 10],
      [2500, 10],
      [6500, 12]
    ]
  });
  const accumulated = run('cumsum(a)', a);
  expect(accumulated.series[0]?.points).toEqual([
    [1000, 4],
    [2500, 12],
    [4000, null],
    [6500, 14],
    [7000, 12],
    [9000, 10]
  ]);
  expect(accumulated.series[0]?.unit).toBe('By/s');
  expect(accumulated.series[1]?.points).toEqual([
    [1000, 10],
    [2500, 20],
    [6500, 32]
  ]);
  const area = run('integral(a)', a);
  expect(area.series[0]?.points).toEqual([
    [1000, null],
    [2500, 6],
    [4000, null],
    [6500, null],
    [7000, 4],
    [9000, 4]
  ]);
  expect(area.series[1]?.points).toEqual([
    [1000, null],
    [2500, 0],
    [6500, 8]
  ]);
  expect(area.series[0]?.unit).toBe('By');
  expect(
    run(
      'integral(a)',
      source(
        'a',
        {
          east: [
            [6500, 2],
            [7000, -2]
          ]
        },
        'By'
      )
    ).series[0]
  ).toMatchObject({
    unit: 'By.s',
    points: [
      [6500, null],
      [7000, -2]
    ]
  });
});

it.each([5, 13, 21, 29])('takes the trailing arithmetic mean of %i complete samples', span => {
  const points: Point[] = Array.from({ length: 35 }, (_, i) => [1000 + i * i * 100, i === 1 ? 90 : 0]);
  const actual = run('rollingavg_' + span + '(a)', source('a', { east: points })).series[0]!;
  expect(actual.unit).toBe('By/s');
  expect(actual.points).toEqual(points.map(([t], i) => [t, i < span - 1 ? null : i <= span ? 90 / span : 0]));
});

it('preserves nested state, distinguishes reported gaps and ignores sibling-only timestamps', () => {
  const a = source('a', {
    east: [
      [1000, 1],
      [2000, 2],
      [3000, 3],
      [4000, 4],
      [5000, 5],
      [6000, null],
      [7000, 7],
      [8000, 8],
      [9000, 9],
      [10000, 10],
      [11000, 11]
    ]
  });
  const b = source('b', {
    east: [
      [1000, 2],
      [1500, 9],
      [2000, 4],
      [5000, 1],
      [11000, 1]
    ]
  });
  expect(run('rollingavg_5(a) + b', a, b).series[0]?.points.filter(p => p[1] !== null)).toEqual([
    [5000, 4],
    [11000, 10]
  ]);
  expect(run('cumsum(rollingavg_5(a))', a).series[0]?.points.filter(p => p[1] !== null)).toEqual([
    [5000, 3],
    [11000, 12]
  ]);
  expect(run('integral(a) / b', a, b).series[0]?.points.slice(0, 3)).toEqual([
    [1000, null],
    [1500, null],
    [2000, 0.25]
  ]);
  expect(run('clamp_min(integral(a), 3)', a).series[0]?.points.slice(4, 7)).toEqual([
    [5000, 4],
    [6000, 3],
    [7000, null]
  ]);
  expect(run('cumsum(a + b)', a, b).series[0]?.points.slice(0, 3)).toEqual([
    [1000, 3],
    [1500, null],
    [2000, 9]
  ]);
});

it('keeps series calls metric-only and validates their actual source references and arity', () => {
  for (const name of ['cumsum', 'integral', 'rollingavg_5', 'rollingavg_13', 'rollingavg_21', 'rollingavg_29']) {
    expect(parseMetricFormula(name + '(abs(b - a))').references).toEqual(['a', 'b']);
    expect(() => parseQueryFormula(name + '(a)')).toThrow();
    expect(() => parseMetricFormula(name + '(a, 2)')).toThrow();
  }
  for (const expression of ['rollingavg_6(a)', 'cumsum()', 'integral(a,b)', 'rollingavg(a,5)'])
    expect(() => parseMetricFormula(expression)).toThrow();
  expect(
    validateMetricPlan({
      version: 1,
      queries: [{ refId: 'a', metric: 'level' }],
      formulas: [{ id: 'f1', expression: 'integral(z)' }]
    })
  ).toEqual([{ row: 'f1', reason: 'reference', reference: 'z' }]);
});

it('keeps representable means and subsecond integral contributions finite at the numeric limits', () => {
  const limit = Number.MAX_VALUE;
  const constant: Point[] = Array.from({ length: 21 }, (_, i) => [1000 + i, limit]);
  expect(run('rollingavg_21(a)', source('a', { east: constant })).series[0]?.points.at(-1)).toEqual([1020, limit]);
  const jump: Point[] = [
    [1000, -limit],
    [1001, limit]
  ];
  expect(run('integral(a)', source('a', { east: jump })).series[0]?.points.at(-1)).toEqual([1001, 2 * (limit / 1000)]);
});

it('preserves a missing SQL bucket through scalar and nested series functions in the saved reader', () => {
  const window = { from: 1000, to: 5000 };
  const frame = {
    schema: {
      fields: [
        { name: '__ts__', type: 'time', unit: null },
        { name: '__value__', type: 'number', unit: null }
      ],
      labels: { team: 'iris' },
      meta: { rollupGapStarts: '3000' }
    },
    data: [
      [1000, 4],
      [2000, 6],
      [4000, 9],
      [5000, 8]
    ]
  };
  const console = {
    context: {
      entityId: null,
      entityType: null,
      entityName: null,
      serviceName: null,
      serviceNamespace: null,
      environment: null,
      collectorId: null,
      instance: null,
      endpoint: null,
      operationName: null,
      start: 1000,
      end: 5000
    },
    query: 'bucketed level',
    datasource: 'greptime-sql',
    queryMode: 'range',
    stats: { totalSeries: 1, nonEmptySeries: 1, latestObservedAt: 5000 },
    results: { refId: 'a', status: 200, msg: null, frames: [frame] },
    emptyStateReason: null,
    errorMessage: null
  };
  const input = metricSourceOutcome('a', {
    state: 'ready',
    truncated: false,
    data: parseMetricResponse(console, window)!
  });
  expect(run('clamp_min(a, 5)', input).series[0]?.points).toEqual([
    [1000, 5],
    [2000, 6],
    [3000, null],
    [4000, 9],
    [5000, 8]
  ]);
  expect(run('clamp_min(integral(a), 5)', input).series[0]?.points).toEqual([
    [1000, null],
    [2000, 5],
    [3000, null],
    [4000, null],
    [5000, 5]
  ]);
  expect(run('cumsum(a)', input).series[0]?.points).toEqual([
    [1000, 4],
    [2000, 10],
    [3000, null],
    [4000, 19],
    [5000, 27]
  ]);
});

it('retains small residuals after cancellation and can recover after a cumulative overflow', () => {
  const a = source('a', {
    east: [
      [1000, 1e18],
      [2000, 1],
      [3000, -1e18]
    ]
  });
  expect(run('cumsum(a)', a).series[0]?.points.at(-1)).toEqual([3000, 1]);
  const overflow = source('a', {
    east: [
      [0, Number.MAX_VALUE],
      [1000, Number.MAX_VALUE],
      [2000, -Number.MAX_VALUE]
    ]
  });
  expect(run('cumsum(a)', overflow).series[0]?.points).toEqual([
    [0, Number.MAX_VALUE],
    [1000, null],
    [2000, Number.MAX_VALUE]
  ]);
});

it('retains the measured endpoint for an integral over equal consecutive seconds', () => {
  const a = source('a', {
    east: [
      [1000, 0],
      [2000, 1e18],
      [3000, 1]
    ]
  });
  expect(run('integral(a)', a).series[0]?.points.at(-1)).toEqual([3000, 1]);
});

it.each([5, 13, 21, 29])('keeps cancellation residuals inside the rolling mean of %i points', span => {
  const points: Point[] = Array.from({ length: span }, (_, i) => [i * 1000, [1e18, 1, -1e18][i] ?? 0]);
  expect(run('rollingavg_' + span + '(a)', source('a', { east: points })).series[0]?.points.at(-1)).toEqual([
    (span - 1) * 1000,
    1 / span
  ]);
});
