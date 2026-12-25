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
import { parseQueryFormula } from '@/shared/query-context/query-formula';
import { executeMetricComposition } from './metric-composition-executor';
import type { MetricSourceResult } from './metric-composition';
import { parseMetricFormula } from './metric-formula';
import type { MetricQueryRow } from './metric-plan';
import { metricPoints, type MetricSeries } from './metric-series';

const functions = ['robust_trend', 'trend_line', 'piecewise_constant'];
const epoch = 1796356800000;
const row = { refId: 'a', metric: 'level', groupBy: 'team', aggregation: 'sum' };
const fixed: MetricQueryRow = { ...row, rollupPlan: { mode: 'fixed', aggregation: 'sum', intervalSeconds: 1 } };
function group(team: string, points: Array<[number, number | null]>): MetricSeries {
  return {
    key: team,
    name: 'level',
    unit: 'By',
    labels: { team },
    allowsGaps: true,
    points: points.map(([t, v]) => [epoch + t, v])
  };
}
async function fit(expressions: string[], series: MetricSeries[], query: MetricQueryRow = fixed) {
  const reads: boolean[] = [];
  const result = await executeMetricComposition(
    { version: 1, queries: [query], formulas: expressions.map((expression, i) => ({ id: 'f' + (i + 1), expression })) },
    (r, observed) => {
      reads.push(!!observed);
      return Promise.resolve({
        refId: r.refId,
        state: 'ready',
        series,
        provenance: { datasource: 'greptime-sql', queryMode: observed ? 'observations' : 'rollup' }
      } satisfies MetricSourceResult);
    }
  );
  return { ...result, reads };
}
describe('window regression on finite grouped scalar observations', () => {
  it.each(functions)('accepts %s exclusively as a unary metric function', (name: string) => {
    expect(parseMetricFormula(name + '(a)').references).toEqual(['a']);
    expect(() => parseMetricFormula(name + '(a,2)')).toThrow();
    expect(() => parseQueryFormula(name + '(a)')).toThrow();
  });
  it('fits the actual irregular timestamps with an intercept and bounds the influence of a symmetric spike', async () => {
    const data = [
      group('iris', [
        [0, 1],
        [1000, 3],
        [4000, 109],
        [6500, null],
        [7000, 15],
        [8000, 17]
      ]),
      group('only', [[0, 0]])
    ];
    const { formulas } = await fit(['robust_trend(a)', 'trend_line(a)'], data);
    const target = [1, 3, 9, 15, 17];
    const times = [0, 1000, 4000, 7000, 8000];
    for (const [i, f] of formulas.entries()) {
      expect(f.state).toBe('ready');
      const g = f.series.find(s => s.labels.team === 'iris')!;
      expect(g.unit).toBe('By');
      expect(g.points).toContainEqual([epoch + 6500, null]);
      expect(metricPoints(g).map(p => p.timestamp - epoch)).toEqual(times);
      expect(metricPoints(f.series.find(s => s.labels.team === 'only')!)).toEqual([]);
      metricPoints(g).forEach((point, j) =>
        expect(point.value).toBeCloseTo(target[j]! + (i === 0 ? 54e-8 / 4 : 20), 9)
      );
    }
  });
  it('fits a staircase with the within-segment means and keeps measured zero and empty buckets', async () => {
    const s = group('east', [
      [1, 0],
      [3, 0],
      [7, null],
      [10, 9],
      [20, 11],
      [24, 10],
      [100, -5],
      [200, -5]
    ]);
    const { formulas } = await fit(
      ['piecewise_constant(a)'],
      [
        s,
        group('zero', [
          [1, 0],
          [5, 0]
        ])
      ]
    );
    expect(formulas[0]?.series.find(g => g.labels.team === 'east')?.points.map(p => p[1])).toEqual([
      0,
      0,
      null,
      10,
      10,
      10,
      -5,
      -5
    ]);
    expect(formulas[0]?.series.find(g => g.labels.team === 'zero')?.points.map(p => p[1])).toEqual([0, 0]);
  });
  it('performs spatial aggregation before fitting and preserves the scalar operand and unit in composition', async () => {
    const data = [
      group('one', [
        [0, 1],
        [10, 3],
        [30, 7]
      ]),
      group('one', [
        [0, 1],
        [10, 1]
      ])
    ];
    const { formulas, reads } = await fit(['trend_line(a)', 'trend_line(abs(a)) + trend_line(a)'], data, row);
    expect(reads).toEqual([false, true]);
    const y = metricPoints(formulas[0]!.series[0]!);
    // At x=0,1,3 the grouped inputs are 2,4,7. OLS has intercept 15/7 and slope 23/14.
    expect(y.map(p => p.value)).toHaveLength(3);
    for (const [i, x] of [0, 1, 3].entries()) expect(y[i]?.value).toBeCloseTo(15 / 7 + (23 * x) / 14, 10);
    expect(formulas[1]?.series[0]?.unit).toBe('By');
    expect(metricPoints(formulas[1]!.series[0]!).map(p => p.value)).toEqual(y.map(p => 2 * p.value));
  });
});

it('retains exact small plateaus and two-point lines next to very large observations', async () => {
  const large = 1e18;
  const { formulas } = await fit(
    functions.map(fn => fn + '(a)'),
    [
      group('steps', [
        [0, 1],
        [1, 1],
        [3, large],
        [6, large]
      ]),
      group('pair', [
        [0, 1],
        [5, large]
      ])
    ]
  );
  expect(metricPoints(formulas[2]!.series.find(g => g.labels.team === 'steps')!).map(p => p.value)).toEqual([
    1,
    1,
    large,
    large
  ]);
  for (const formula of formulas.slice(0, 2)) {
    expect(metricPoints(formula.series.find(g => g.labels.team === 'pair')!).map(p => p.value)).toEqual([1, large]);
  }
});

it('prefers the earliest equal gain and keeps the one-segment fit at the five-percent threshold', async () => {
  const { formulas } = await fit(
    ['piecewise_constant(a)'],
    [
      group('tie', [
        [0, 0],
        [1, 0],
        [2, 5],
        [5, 10],
        [6, 10]
      ]),
      group('threshold', [
        [0, -Math.sqrt(38)],
        [1, Math.sqrt(38)],
        [2, 2],
        [3, 2]
      ])
    ]
  );
  const get = (team: string) => metricPoints(formulas[0]!.series.find(s => s.labels.team === team)!).map(p => p.value);
  const tie = get('tie');
  expect(tie.slice(0, 2)).toEqual([0, 0]);
  for (const point of tie.slice(2)) expect(point).toBeCloseTo(25 / 3, 12);
  for (const point of get('threshold')) expect(point).toBeCloseTo(1, 12);
});

it('uses the authored legacy timeline and rejects a native histogram without a scalar projection', async () => {
  const s = group('one', [
    [1, 0],
    [5, 3]
  ]);
  const legacy = await fit(['trend_line(a)'], [s], { ...row, temporalAggregation: 'rate' });
  expect(legacy.reads).toEqual([false]);
  expect(metricPoints(legacy.formulas[0]!.series[0]!)).toHaveLength(2);
  const result = await fit(
    functions.map(fn => fn + '(a)'),
    [{ ...s, histograms: [] }]
  );
  expect(result.formulas.map(f => [f.state, f.reason])).toEqual(functions.map(() => ['unavailable', 'samples']));
});

it('stops after eight constant segments even when another legal split clears the penalty', async () => {
  const blocks = [-5, 4, 2, 0, 1, 0, -1, -5, 2, 1, -3, 5, 0, -4];
  const data = blocks.flatMap(v => [v, v]).map((v, i): [number, number] => [i, v]);
  const { formulas } = await fit(['piecewise_constant(a)'], [group('steps', data)]);
  const values = metricPoints(formulas[0]!.series[0]!).map(p => p.value);
  expect(values.flatMap((v, i) => (i === 0 || v !== values[i - 1] ? [i] : []))).toEqual([0, 2, 6, 16, 20, 22, 24, 26]);
});

it.each(['trend_line', 'robust_trend'])('retains a small fitted intercept in %s', async (name: string) => {
  const data = group('ramp', [
    [0, 1],
    [1000, 1e18],
    [2000, 2e18]
  ]);
  const { formulas } = await fit([name + '(a)'], [data]);
  // At the first timestamp the OLS weights are 5/6, 1/3 and -1/6.
  // All three residuals are within the Huber quadratic region.
  for (const formula of formulas) {
    const points = metricPoints(formula.series[0]!);
    expect(points[0]?.value).toBeCloseTo(5 / 6, 12);
    expect(points.slice(1).map(point => point.value)).toEqual([1e18, 2e18]);
  }
});
