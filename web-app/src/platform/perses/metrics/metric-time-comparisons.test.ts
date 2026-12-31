/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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
import { parseQueryFormula } from '@/shared/query-context/query-formula';
import { executeMetricComposition } from './metric-composition-executor';
import type { MetricSourceResult } from './metric-composition';
import type { MetricPlan, MetricQueryRow } from './metric-plan';

const row: MetricQueryRow = { refId: 'a', metric: 'queue', groupBy: 'team', timeShiftSeconds: 60 };
const chartTime = Date.UTC(2026, 10, 30, 12);

it.each([
  ['timeshift(a, -97)', 97],
  ['hour_before(a)', 3600],
  ['day_before(a)', 86_400],
  ['week_before(a)', 604_800],
  ['month_before(a)', 2_419_200]
] as const)('loads the historical input for %s and retains only authored rows in the result', async (expr, offset) => {
  const reads: number[] = [];
  const load = (input: MetricQueryRow): Promise<MetricSourceResult> => {
    const seconds = input.timeShiftSeconds ?? 0;
    reads.push(seconds);
    return Promise.resolve({
      refId: input.refId,
      state: 'ready',
      series: [
        {
          key: input.refId,
          name: 'queue',
          unit: 'ms',
          labels: { team: 'orders' },
          points: [[chartTime, seconds === 60 ? 4 : 11]]
        }
      ]
    });
  };
  const plan: MetricPlan = {
    version: 1,
    queries: [row],
    formulas: [
      { id: 'f1', expression: expr },
      { id: 'f2', expression: `a - ${expr}` }
    ]
  };
  const result = await executeMetricComposition(plan, load);
  expect(reads).toEqual([60, 60 + offset]);
  expect(result.sources.map(s => s.refId)).toEqual(['a']);
  expect(result.formulas.map(f => f.series[0]?.points)).toEqual([[[chartTime, 11]], [[chartTime, -7]]]);
  expect(result.formulas[0]?.series[0]).toMatchObject({ labels: { team: 'orders' }, unit: 'ms' });
  expect(() => parseQueryFormula(expr)).toThrow();
});

it.each([
  'timeshift(a,97)',
  'timeshift(a,-0)',
  'timeshift(a,-2.5)',
  'timeshift(a,-b)',
  'timeshift(a,-9007199254741)',
  'hour_before(a,4)'
])('rejects an invalid metric comparison %s', expression =>
  expect(() => parseQueryFormula(expression, 'metrics')).toThrow()
);

it('reads the nested interval once and preserves missing history independently for each input', async () => {
  const queries = [
    { refId: 'a', metric: 'queue' },
    { refId: 'b', metric: 'age' }
  ];
  const expressions = ['hour_before(timeshift(a, -97))', 'timeshift(a+b,-3697)', 'a-b'];
  const reads: Array<[string, number]> = [];
  const plan: MetricPlan = {
    version: 1,
    queries,
    formulas: expressions.map((expression, i) => ({ id: 'f' + (i + 1), expression }))
  };
  const result = await executeMetricComposition(plan, input => {
    const seconds = input.timeShiftSeconds ?? 0;
    reads.push([input.metric, seconds]);
    if (input.metric === 'age' && seconds) return Promise.resolve({ refId: input.refId, state: 'empty', series: [] });
    const value = seconds ? 0 : input.metric === 'age' ? 4 : 2;
    const series = [{ key: input.refId, name: input.metric, labels: {}, unit: 's', points: [[chartTime, value]] }];
    return Promise.resolve({ refId: input.refId, state: 'ready', series });
  });
  expect(reads.sort()).toEqual([
    ['age', 0],
    ['age', 3697],
    ['queue', 0],
    ['queue', 3697]
  ]);
  expect(result.formulas.map(formula => [formula.state, formula.series[0]?.points])).toEqual([
    ['ready', [[chartTime, 0]]],
    ['empty', [[chartTime, null]]],
    ['ready', [[chartTime, -2]]]
  ]);
});

it('retains the native buckets, unit and group of a historical distribution', async () => {
  const histogram = { count: 5, sum: '42', buckets: [{ rule: 0, lower: '0', upper: '10', count: 5 }] };
  const sample = { timestamp: chartTime, histogram };
  const plan: MetricPlan = { version: 1, queries: [row], formulas: [{ id: 'f1', expression: 'hour_before(a)' }] };
  const result = await executeMetricComposition(plan, input =>
    Promise.resolve({
      refId: input.refId,
      state: 'ready',
      series: [
        {
          key: input.refId,
          name: 'latency',
          labels: { team: 'iris' },
          unit: 'count',
          histogramUnit: 'ms',
          points: [[chartTime, 5]],
          histograms: input.timeShiftSeconds === 3660 ? [sample] : []
        }
      ]
    })
  );
  expect(result.formulas[0]).toMatchObject({
    state: 'ready',
    series: [
      {
        refId: 'f1',
        histogramUnit: 'ms',
        labels: { team: 'iris' },
        histograms: [sample],
        points: [[chartTime, 5]]
      }
    ]
  });
});
