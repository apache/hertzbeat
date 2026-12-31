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
import { compositionSeries, type MetricSourceResult } from './metric-composition';
import type { MetricPlan } from './metric-plan';

const start = Date.UTC(2025, 9);
const slot = 600_000;
function run(values: number[], expression: string) {
  const plan: MetricPlan = {
    version: 1,
    queries: [
      {
        refId: 'a',
        metric: 'level',
        groupBy: 'station',
        aggregation: 'avg',
        rollupPlan: { mode: 'fixed', intervalSeconds: slot / 1000, aggregation: 'avg' }
      }
    ],
    formulas: [{ id: 'f1', expression }]
  };
  return executeMetricComposition(
    plan,
    (_row, _observations, _selection, earlier?: { from: number; to: number }) =>
      Promise.resolve({
        refId: 'a',
        state: earlier ? 'empty' : 'ready',
        provenance: { datasource: 'greptime-sql', queryMode: 'rollup' },
        series: earlier
          ? []
          : [
              {
                key: 'a',
                name: 'level',
                labels: { station: 'bay' },
                unit: 'm',
                points: values.map((v, i) => [start + i * slot, v])
              }
            ]
      }),
    undefined,
    { from: start, to: start + (values.length - 1) * slot }
  );
}

it('recognizes the three documented Metrics algorithms and positive widths', () => {
  for (const expr of [
    "anomalies(a, 'basic', .25)",
    "anomalies(b, 'agile', 3)",
    "anomalies(c, 'robust', 2, seasonality='daily')"
  ]) {
    expect(parseQueryFormula(expr, 'metrics').ast.kind).toBe('anomalies');
    expect(() => parseQueryFormula(expr)).toThrow();
  }
  for (const expr of [
    "anomalies(a,'basic',0)",
    "anomalies(a,'basic',1,seasonality='daily')",
    "anomalies(a,'agile',1e999)",
    "anomalies(abs(a),'robust',2)"
  ])
    expect(() => parseQueryFormula(expr, 'metrics')).toThrow();
});

it('compares a spike to strictly earlier measurements and leaves the warm-up missing', async () => {
  const result = await run([10, 10, 10, 90, 10], "anomalies(a, 'basic', 2)");
  const formula = result.formulas[0]!;
  expect(formula.state).toBe('ready');
  expect(formula.series.map(s => s.name)).toEqual(['f1.anomalies.lower', 'f1.anomalies.upper']);
  for (const band of formula.series) {
    expect(band.labels).toEqual({ station: 'bay' });
    expect(band.unit).toBe('m');
    expect(band.allowsGaps).toBe(true);
    expect(band.points.slice(0, 4).map(p => p[1])).toEqual([null, null, null, 10]);
  }
  expect(result.sources[0]!.series[0]!.points[3]![1]).toBe(90);
});

const shortWindow = { from: start, to: start + slot - 1 };
const row = {
  refId: 'a',
  metric: 'level',
  groupBy: 'station',
  aggregation: 'avg',
  metricFilter: 'team=bay',
  rollupPlan: { mode: 'fixed' as const, aggregation: 'avg' as const, intervalSeconds: slot / 1000 }
};
const duplicate: MetricPlan = {
  version: 1,
  queries: [row],
  formulas: [
    { id: 'f1', expression: "anomalies(a, 'basic', 2)", alias: 'Tide' },
    { id: 'f2', expression: "anomalies(a, 'basic', .5)" }
  ]
};
function source(points: number[][], mode = 'rollup'): MetricSourceResult {
  return {
    refId: 'a',
    state: points.length ? 'ready' : 'empty',
    provenance: { datasource: 'greptime-sql', queryMode: mode },
    series: points.length ? [{ key: 'station', name: 'level', labels: { station: 'bay' }, unit: 'm', points }] : []
  };
}
it('reuses a scoped earlier read, keeps UTC output bounded and disambiguates both edges of an alias', async () => {
  const ranges: Array<{ from: number; to: number }> = [];
  const result = await executeMetricComposition(
    duplicate,
    (requested, physical, selection, range) => {
      expect(requested).toEqual(row);
      expect(selection).toBeUndefined();
      if (!range) return Promise.resolve(source([[start, 500]]));
      ranges.push(range);
      expect(physical).toBe(false);
      return Promise.resolve(
        source(
          [
            [-3, 7],
            [-2, 7],
            [-1, 7]
          ].map(([offset, v]) => [start + offset! * slot, v!])
        )
      );
    },
    undefined,
    shortWindow
  );
  expect(ranges).toEqual([{ from: start - 12 * slot, to: start - 1 }]);
  const lines = compositionSeries(result).filter(line => line.refId === 'f1');
  expect(lines.map(s => s.alias)).toEqual(['Tide.lower', 'Tide.upper']);
  expect(lines.map(s => s.points)).toEqual([[[start, 7]], [[start, 7]]]);
});

it('distinguishes no visible measurements, cold history, failed reads and noncomparable native sources', async () => {
  const check = async (visible: MetricSourceResult, history: MetricSourceResult) =>
    (
      await executeMetricComposition(
        duplicate,
        (_row, _p, _s, range) => Promise.resolve(range ? history : visible),
        undefined,
        shortWindow
      )
    ).formulas[0];
  const visible = source([[start, 1]]);
  expect(await check(source([]), visible)).toMatchObject({ state: 'empty', series: [] });
  expect(await check(visible, source([]))).toMatchObject({ state: 'unavailable', reason: 'history' });
  expect(await check(visible, { refId: 'a', state: 'error', series: [] })).toMatchObject({
    state: 'unavailable',
    reason: 'source'
  });
  expect(await check(visible, source([[start, 1]]))).toMatchObject({ reason: 'source' });
  expect(await check(source([[start, 1]], 'interpolation'), visible)).toMatchObject({ reason: 'source' });
  const changedUnit = source([[start - slot, 1]]);
  changedUnit.series[0]!.unit = 's';
  expect(await check(visible, changedUnit)).toMatchObject({ state: 'unavailable', reason: 'source' });
  const abort = new AbortController();
  await expect(
    executeMetricComposition(
      duplicate,
      (_row, _p, _s, range) => {
        if (range) abort.abort();
        return Promise.resolve(visible);
      },
      abort.signal,
      shortWindow
    )
  ).rejects.toMatchObject({ name: 'AbortError' });
});

it('warms a three-week hourly graph from a bounded six-week read', async () => {
  const hour = 3_600_000;
  const week = 168 * hour;
  const queried: Array<{ from: number; to: number }> = [];
  const plan: MetricPlan = {
    version: 1,
    queries: [{ ...row, rollupPlan: { mode: 'fixed', intervalSeconds: 3600, aggregation: 'avg' } }],
    formulas: [{ id: 'f1', expression: "anomalies(a, 'robust', 2)" }]
  };
  const result = await executeMetricComposition(
    plan,
    (_r, _p, _s, earlier) => {
      if (!earlier) return Promise.resolve(source([[start, 99]]));
      queried.push(earlier);
      return Promise.resolve(source([3, 2, 1].map(n => [start - n * week, 10])));
    },
    undefined,
    { from: start, to: start + 3 * week - 1 }
  );
  expect(queried).toEqual([{ from: start - 6 * week, to: start - 1 }]);
  expect(result.formulas[0]?.series[0]?.points).toEqual([[start, 10]]);
});

it('distinguishes a band outside binary64 range from too little history', async () => {
  const result = await run([-Number.MAX_VALUE, 0, Number.MAX_VALUE, 1], "anomalies(a, 'basic', 2)");
  expect(result.formulas[0]).toMatchObject({ state: 'unavailable', reason: 'precision', series: [] });
});

it('skips history for a visible frame containing only a missing scalar', async () => {
  const visible = source([[start, 1]]);
  visible.series[0]!.points = [[start, null]];
  let historyReads = 0;
  const result = await executeMetricComposition(
    duplicate,
    (_row, _p, _s, range) => {
      if (range) historyReads++;
      return Promise.resolve(range ? source([]) : visible);
    },
    undefined,
    shortWindow
  );
  expect(result.formulas[0]).toMatchObject({ state: 'empty', series: [] });
  expect(historyReads).toBe(0);
});
