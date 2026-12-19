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
import { parseQueryFormula } from '@/shared/query-context/query-formula';
import { executeMetricComposition } from './metric-composition-executor';
import type { MetricSourceResult } from './metric-composition';
import { evaluateMetricComposition } from './metric-evaluation';
import { parseMetricFormula } from './metric-formula';
import type { MetricPlan, MetricQueryRow } from './metric-plan';
import { groupRateSeries } from './metric-rate-grouping';

const names = [
  'ewma_1',
  'ewma_3',
  'ewma_5',
  'ewma_7',
  'ewma_10',
  'ewma',
  'ewma_20',
  'median',
  'median_3',
  'median_5',
  'median_7',
  'median_9'
];
type Point = [number, number | null];
function frame(refId: string, groups: Record<string, Point[]>): MetricSourceResult {
  return {
    refId,
    state: 'ready',
    provenance: { datasource: 'greptime-sql', queryMode: 'observations' },
    series: Object.entries(groups).map(([team, points]) => ({
      key: team,
      name: refId,
      labels: { team },
      unit: 'ms',
      allowsGaps: true,
      points
    }))
  };
}
function plan(
  expressions: string[],
  rows: MetricQueryRow[] = [{ refId: 'a', metric: 'duration', groupBy: 'team' }]
): MetricPlan {
  return {
    version: 1,
    queries: rows,
    formulas: expressions.map((expression, i) => ({ id: 'f' + (i + 1), expression }))
  };
}
function run(expression: string, points: Point[]) {
  return evaluateMetricComposition(plan([expression]), [frame('a', { iris: points })])[0]!.series[0]!;
}

it.each(names)('accepts %s as a unary metric function', name => {
  expect(parseMetricFormula(name + '(a)').references).toEqual(['a']);
  expect(() => parseMetricFormula(name + '(a,0.3)')).toThrow();
  expect(() => parseQueryFormula(name + '(a)')).toThrow();
});
it.each([
  ['ewma_1', 1],
  ['ewma_3', 3],
  ['ewma_5', 5],
  ['ewma_7', 7],
  ['ewma_10', 10],
  ['ewma', 20],
  ['ewma_20', 20]
] as const)('seeds %s at the first submission and gives the next observation its span weight', (name, span) => {
  const result = run(name + '(a)', [
    [1000, 0],
    [2400, 21],
    [7700, 0]
  ]);
  expect(result.unit).toBe('ms');
  const alpha = 2 / (span + 1);
  expect(result.points[0]).toEqual([1000, 0]);
  expect(result.points[1]?.[1]).toBeCloseTo(21 * alpha, 12);
  expect(result.points[2]?.[1]).toBeCloseTo(21 * alpha * (1 - alpha), 12);
});
it.each([
  ['median', 3],
  ['median_3', 3],
  ['median_5', 5],
  ['median_7', 7],
  ['median_9', 9]
] as const)('%s uses a full trailing window of reported values', (name, span) => {
  const values = [7, -3, 0, 0, 100, 4, 9, -21, 3, 8, 5];
  const samples: Point[] = values.map((x, i) => [1000 + 100 * i * i, x]);
  expect(run(name + '(a)', samples).points).toEqual(
    samples.map(([t], i) => [
      t,
      i + 1 < span ? null : values.slice(i + 1 - span, i + 1).sort((a, b) => a - b)[(span - 1) / 2]
    ])
  );
});
it('uses exact grouped submissions and keeps the ordinary query grid independent', async () => {
  const raw = frame('a', {
    iris: [
      [1000, 1],
      [2600, 0],
      [5000, 5]
    ],
    jade: [[1200, -2]]
  });
  raw.series.push({
    ...raw.series[0]!,
    key: 'another-host',
    points: [
      [1000, 9],
      [2600, 4]
    ]
  });
  const shown = {
    ...frame('a', {
      iris: [
        [1000, 57],
        [3000, 12]
      ]
    }),
    provenance: { datasource: 'Greptime-promql', queryMode: 'promql' }
  };
  const load = vi.fn((_row: MetricQueryRow, obs?: boolean) => Promise.resolve(obs ? raw : shown));
  const out = await executeMetricComposition(plan(['ewma_3(a)', 'median(a)', 'abs(a)']), load);
  expect(out.formulas[0]?.series[0]?.points).toEqual([
    [1000, 10],
    [2600, 7],
    [5000, 6]
  ]);
  expect(out.formulas[0]?.series[1]?.points).toEqual([[1200, -2]]);
  expect(out.formulas[1]?.series[0]?.points).toEqual([
    [1000, null],
    [2600, null],
    [5000, 5]
  ]);
  expect(out.formulas[1]?.series[1]?.points).toEqual([[1200, null]]);
  expect(out.formulas[2]?.series[0]?.points).toEqual(shown.series[0]?.points);
  expect(load).toHaveBeenCalledTimes(2);
});
it('starts fresh after an explicit missing bucket and does not count a sibling-only timestamp', async () => {
  const a = frame('a', {
    iris: [
      [1000, 4],
      [2000, 8],
      [3000, null],
      [4000, 0],
      [5000, 2],
      [6000, 1]
    ]
  });
  const b = frame('b', {
    iris: [
      [1500, 200],
      [2000, 0],
      [6000, 0]
    ]
  });
  const rows = ['a', 'b'].map(refId => ({
    refId,
    metric: 'duration',
    groupBy: 'team',
    rollupPlan: { mode: 'fixed' as const, aggregation: 'sum' as const, intervalSeconds: 1 }
  }));
  const load = vi.fn((row: MetricQueryRow) => Promise.resolve(row.refId === 'a' ? a : b));
  const out = await executeMetricComposition(plan(['ewma_3(a)', 'median_3(a)', 'median_3(a)+b'], rows), load);
  expect(out.formulas[0]?.series[0]?.points).toEqual([
    [1000, 4],
    [2000, 6],
    [3000, null],
    [4000, 0],
    [5000, 1],
    [6000, 1]
  ]);
  expect(out.formulas[1]?.series[0]?.points).toEqual([
    [1000, null],
    [2000, null],
    [3000, null],
    [4000, null],
    [5000, null],
    [6000, 1]
  ]);
  expect(out.formulas[2]?.series[0]?.points.at(-1)).toEqual([6000, 1]);
  expect(load).toHaveBeenCalledTimes(2);
});

it('keeps the grouped rollup gap when a sibling rate also loads physical streams', async () => {
  const a = frame('a', {
    iris: [
      [1000, 2],
      [2000, 4],
      [3000, null],
      [4000, 10],
      [5000, 14],
      [6000, 20]
    ]
  });
  const physical = frame('a', {
    iris: [
      [1000, 2],
      [2000, 4]
    ]
  });
  physical.series.push({
    ...physical.series[0]!,
    key: 'later-host',
    points: [
      [4000, 10],
      [5000, 14],
      [6000, 20]
    ]
  });
  const b = frame('b', {
    iris: [
      [1000, 1],
      [2000, 2],
      [3000, 3],
      [4000, 4],
      [5000, 5],
      [6000, 6]
    ]
  });
  const rows: MetricQueryRow[] = [
    {
      refId: 'a',
      metric: 'offset',
      groupBy: 'team',
      rollupPlan: { mode: 'fixed', aggregation: 'sum', intervalSeconds: 1 }
    },
    { refId: 'b', metric: 'counter', groupBy: 'team' }
  ];
  const load = (row: MetricQueryRow, observed?: boolean) =>
    Promise.resolve(row.refId === 'b' ? b : observed ? physical : a);
  const mixed = await executeMetricComposition(plan(['median_3(a) + diff(b)', 'diff(a)'], rows), load);
  expect(mixed.formulas[0]?.series[0]?.points).toEqual([
    [1000, null],
    [2000, null],
    [3000, null],
    [4000, null],
    [5000, null],
    [6000, 15]
  ]);
  const once = vi.fn(load);
  await executeMetricComposition(plan(['median_3(a) + diff(b)'], rows), once);
  expect(once.mock.calls.filter(([, obs]) => obs).map(([row]) => row.refId)).toEqual(['b']);
});
it('handles finite opposite-sign extremes and preserves span-one identity', () => {
  const m = Number.MAX_VALUE;
  expect(
    run('ewma_3(a)', [
      [100, m],
      [200, -m],
      [300, 0]
    ]).points
  ).toEqual([
    [100, m],
    [200, 0],
    [300, 0]
  ]);
  expect(
    run('ewma_1(a)', [
      [100, m],
      [200, 1]
    ]).points.at(-1)
  ).toEqual([200, 1]);
});

it.each([
  ['ewma_3', 12, '12.25'],
  ['ewma_5', 12, '13.02'],
  ['ewma_10', 19, '16.05'],
  ['ewma_20', 19, '15.31']
] as const)('reproduces the published %s legend for the repeating 10-to-19 series', (name, last, shown) => {
  const samples: Point[] = Array.from({ length: 301 + last - 10 }, (_, i) => [1000 + i * i, 10 + (i % 10)]);
  const value = run(name + '(a)', samples).points.at(-1)?.[1];
  expect(typeof value).toBe('number');
  expect(Number(value).toFixed(2)).toBe(shown);
});

it('distinguishes an empty observation read from a failed read even when the displayed grid has values', async () => {
  const shown = frame('a', { iris: [[1000, 40]] });
  for (const state of ['empty', 'error'] as const) {
    const actual = { ...shown, state, series: [] };
    const result = await executeMetricComposition(plan(['ewma(a)', 'median(a)']), (_row, observed) =>
      Promise.resolve(observed ? actual : shown)
    );
    for (const formula of result.formulas) {
      expect(formula.state).toBe(state === 'empty' ? 'empty' : 'unavailable');
      expect(formula.series).toEqual([]);
    }
  }
});

it('restarts support in a newly selected time window and after a cutoff sample', () => {
  const points: Point[] = [
    [1000, 8],
    [2000, 10],
    [3000, 300],
    [4000, 2],
    [5000, 0],
    [6000, 1]
  ];
  expect(run('ewma_3(a)', points.slice(3)).points).toEqual([
    [4000, 2],
    [5000, 1],
    [6000, 1]
  ]);
  expect(run('median(cutoff_max(a,20))', points).points).toEqual([
    [1000, null],
    [2000, null],
    [3000, null],
    [4000, null],
    [5000, null],
    [6000, 1]
  ]);
});

it.each([
  ['sum', 1],
  ['avg', 1 / 3]
] as const)('keeps the residual of physical samples grouped by %s', async (aggregation, expected) => {
  const input = frame('a', { iris: [[1000, 1e18]] });
  for (const [i, value] of [1, -1e18].entries()) {
    input.series.push({ ...input.series[0]!, key: 'other-' + i, points: [[1000, value]] });
  }
  const rows = [{ refId: 'a', metric: 'duration', groupBy: 'team', aggregation }];
  const result = await executeMetricComposition(plan(['ewma_1(a)'], rows), () => Promise.resolve(input));
  expect(result.formulas[0]?.series[0]?.points).toEqual([[1000, expected]]);
});

it.each([
  ['stddev', [1, 1 + Number.EPSILON], Number.EPSILON / 2],
  ['stddev', [-1e200, 1e200], 1e200],
  ['stddev', [-1e-200, 1e-200], 1e-200],
  ['p50', [Number.MIN_VALUE, 5 * Number.MIN_VALUE], 3 * Number.MIN_VALUE],
  ['p12.50', [-12, 4], -10]
] as const)('retains the measured spread or percentile of an outer %s bucket', (aggregation, values, expected) => {
  const input = frame('a', { iris: values.map((v, i) => [1000 + i * 1000, v]) });
  const row: MetricQueryRow = {
    refId: 'a',
    metric: 'duration',
    rollupPlan: {
      mode: 'fixed',
      intervalSeconds: 1,
      aggregation: 'sum',
      layers: [{ kind: 'time', intervalSeconds: 3, aggregation }]
    }
  };
  expect(groupRateSeries(input.series, row)[0]?.points).toEqual([[0, expected]]);
});
