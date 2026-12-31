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
import { parseQueryFormula } from '@/shared/query-context/query-formula';
import type { MetricSourceResult } from './metric-composition';
import { executeMetricComposition } from './metric-composition-executor';
import { parseMetricFormula } from './metric-formula';
import type { MetricPlan } from './metric-plan';

const times = Array.from({ length: 16 }, (_, i) => 1000 + 10 * i * (i + 1));
const noisy = times.map((_, i) => (i % 2 ? 4 : 0));
const trend = times.map((_, i) => 2 * i);
function source(refId: string, groups: Record<string, (number | null)[]>, marked = true): MetricSourceResult {
  return {
    refId,
    state: 'ready',
    provenance: { datasource: marked ? 'greptime-sql' : 'prometheus', queryMode: marked ? 'observations' : 'promql' },
    series: Object.entries(groups).map(([team, values]) => ({
      name: refId,
      key: team,
      labels: { team },
      unit: 'By',
      allowsGaps: true,
      points: values.map((v, i) => [times[i]!, v])
    }))
  };
}
const plan: MetricPlan = {
  version: 1,
  queries: ['a', 'b'].map(refId => ({ refId, metric: refId, groupBy: 'team' })),
  formulas: [
    { id: 'f1', expression: 'autosmooth(a)' },
    { id: 'f2', expression: 'autosmooth(b)' }
  ]
};

it('chooses one span across groups and a separate span for a second metric on its own submitted timestamps', async () => {
  const a = source('a', { noise: noisy, ramp: trend, sparse: [0, null, 0] });
  const b = source('b', { ramp: trend });
  const result = await executeMetricComposition(plan, (row, measured) =>
    Promise.resolve(measured ? (row.refId === 'a' ? a : b) : source(row.refId, { display: [999] }, false))
  );
  const series = result.formulas[0]!.series;
  const values = (group: string) => series.find(s => s.labels.team === group)?.points.map(p => p[1]);
  expect(values('noise')).toEqual([0, ...Array(15).fill(2)]);
  expect(values('ramp')).toEqual(trend.map((value, i) => (i ? value - 1 : value)));
  expect(values('sparse')).toEqual([0, null, 0]);
  expect(result.formulas[1]!.series[0]?.points).toEqual(b.series[0]!.points);
  expect(series.every(s => s.unit === 'By')).toBe(true);
  expect(series.find(s => s.labels.team === 'noise')?.points.map(p => p[0])).toEqual(times);
});

it('accepts only a unary metrics expression within the metrics grammar', () => {
  expect(parseMetricFormula('autosmooth(a)').references).toEqual(['a']);
  for (const expr of ['autosmooth()', 'autosmooth(a,3)']) expect(() => parseMetricFormula(expr)).toThrow();
  expect(() => parseQueryFormula('autosmooth(a)')).toThrow();
});

it('returns unavailable for an unmarked raw timeline even if the ordinary chart has finite data', async () => {
  const result = await executeMetricComposition(plan, row =>
    Promise.resolve(source(row.refId, { ramp: trend }, false))
  );
  expect(result.formulas.map(f => f.state)).toEqual(['unavailable', 'unavailable']);
});

async function smooth(input: MetricSourceResult, expression = 'autosmooth(a)') {
  const result = await executeMetricComposition(
    { ...plan, queries: [plan.queries[0]!], formulas: [{ id: 'f1', expression }] },
    () => Promise.resolve(input)
  );
  return result.formulas[0]!;
}

it('preserves an unperturbed time-linear trend when the submission cadence alternates', async () => {
  const input = source('a', { trend });
  const tick = trend.map((_, i) => Math.floor(i / 2) * 10 + (i % 2));
  input.series[0]!.points = tick.map(t => [1500 + t * 1000, 100 + 3 * t]);
  expect((await smooth(input)).series[0]!.points).toEqual(input.series[0]!.points);
});

it('keeps observed zeros, resets the trailing mean at a gap, and reselects when the noisy history leaves the range', async () => {
  const input = source('a', { noise: noisy, gap: [8, 0, null, 10, 0], ramp: trend, singleton: [0] });
  const values = (await smooth(input)).series;
  expect(values.find(s => s.labels.team === 'gap')?.points.map(p => p[1])).toEqual([8, 4, null, 10, 5]);
  expect(values.find(s => s.labels.team === 'singleton')?.points).toEqual([[times[0], 0]]);
  const narrow = source('a', { ramp: trend.slice(8) });
  expect((await smooth(narrow)).series[0]!.points).toEqual(narrow.series[0]!.points);
  const empty = await smooth({ ...input, state: 'empty', series: [] });
  expect(empty).toMatchObject({ state: 'empty', series: [] });
  expect(empty.reason).toBeUndefined();
});

it('reports ambiguous native rollup groups separately from a window with no samples', async () => {
  const input = source('a', { north: trend });
  input.series.push({ ...input.series[0]!, key: 'duplicate' });
  const result = await executeMetricComposition(
    {
      ...plan,
      queries: [{ ...plan.queries[0]!, rollupPlan: { mode: 'fixed', aggregation: 'sum', intervalSeconds: 10 } }],
      formulas: [plan.formulas[0]!]
    },
    () => Promise.resolve(input)
  );
  expect(result.formulas[0]).toMatchObject({ state: 'unavailable', reason: 'labels', series: [] });
});

it('selects the shortest smooth span for a four-sample cycle and uses its partial prefix', async () => {
  const wave = times.map((_, i) => (i % 4 >= 2 ? 8 : 0));
  const result = await smooth(source('a', { wave }));
  expect(result.series[0]!.points.map(point => point[1])).toEqual([0, 0, 8 / 3, ...Array<number>(13).fill(4)]);
});

it('keeps a lone spike, a constant and sparse measurements and composes with arithmetic on either side', async () => {
  const spike = trend.map((_, i) => (i === 8 ? 100 : 0));
  const input = source('a', { spike, constant: times.map(() => 7), sparse: [null, 0] });
  const output = await smooth(input, '2 * autosmooth(3 * a)');
  for (const original of input.series) {
    expect(output.series.find(s => s.labels.team === original.labels.team)?.points).toEqual(
      original.points.map(([t, v]) => [t, v === null ? null : 6 * Number(v)])
    );
  }
});

it('selects independently of group order and rounds finite extremes without fabricating zero', async () => {
  const tiny = Number.MIN_VALUE,
    large = Number.MAX_VALUE;
  const input = source('a', { noise: noisy, extremes: [large, large, -large, null, tiny, tiny, 0] });
  const evaluate = async () =>
    (await smooth(input)).series.find(s => s.labels.team === 'extremes')!.points.map(p => p[1]);
  expect(await evaluate()).toEqual([large, large, 0, null, tiny, tiny, null]);
  input.series.reverse();
  expect(await evaluate()).toEqual([large, large, 0, null, tiny, tiny, null]);
});
