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

import { describe, expect, it } from 'vitest';
import { parseQueryFormula } from '@/shared/query-context/query-formula';
import { compositionSeries } from './metric-composition';
import { executeMetricComposition } from './metric-composition-executor';
import { forecastPoints } from './metric-forecast-model';
import type { MetricSeries } from './metric-series';
import type { MetricPlan, MetricQueryRow } from './metric-plan';

const slot = 1_200_000;
const start = Date.UTC(2025, 9, 1);
const values = [10, 30, 50, 14, 34, 54];

function samples(readings: Array<number | null>, station = 'bay'): MetricSeries {
  return {
    key: station,
    name: 'level',
    labels: { station },
    unit: 'm',
    points: readings.map((v, i) => [start + i * slot, v])
  };
}

async function compute(
  expression: string,
  series: MetricSeries[],
  end: number,
  mode = 'rollup',
  patch: Partial<MetricQueryRow> = {}
) {
  const plan: MetricPlan = {
    version: 1,
    queries: [
      {
        refId: 'a',
        metric: 'level',
        groupBy: 'station',
        aggregation: 'avg',
        rollupPlan: { mode: 'fixed', intervalSeconds: slot / 1000, aggregation: 'avg' },
        ...patch
      }
    ],
    formulas: [{ id: 'f1', expression }]
  };
  const result = await executeMetricComposition(
    plan,
    row =>
      Promise.resolve({
        refId: row.refId,
        state: series.length ? 'ready' : 'empty',
        series,
        provenance: { datasource: 'greptime-sql', queryMode: mode }
      }),
    undefined,
    { from: start, to: end }
  );
  return result.formulas[0]!;
}

describe('forecast bands', () => {
  it('recognizes the public linear and seasonal signatures only for Metrics', () => {
    for (const text of [
      "forecast(a, 'linear', 2)",
      'forecast(b, "seasonal", 1.5)',
      "forecast(c, 'seasonal', 1, seasonality='weekly')"
    ]) {
      expect(parseQueryFormula(text, 'metrics').ast.kind).toBe('forecast');
      expect(() => parseQueryFormula(text)).toThrow();
    }
    for (const text of [
      "forecast(a, 'linear', .99)",
      "forecast(a, 'seasonal', 1, seasonality='monthly')",
      "forecast(a, 'linear', 2, seasonality='daily')",
      "forecast(cumsum(a), 'linear', 2)",
      "2 * forecast(a, 'seasonal', 2)"
    ])
      expect(() => parseQueryFormula(text, 'metrics')).toThrow();
  });

  it('extrapolates after the selected window and keeps station identity and source units', async () => {
    const end = start + 6 * slot - 1;
    const result = await compute(
      "forecast(a, 'linear', 2)",
      [samples([1, 3, 5, 7, 9, 11]), samples([7, 7, 7, 7, 7, 7], 'port')],
      end
    );
    expect(result.state).toBe('ready');
    expect(result.series).toHaveLength(6);
    for (const s of result.series) {
      expect(s.unit).toBe('m');
      expect(s.alias).toBe(s.name);
      expect(s.points).toHaveLength(6);
      expect(s.points[0]![0]).toBe(end + 1);
      expect(s.points[0]![1]).toBeCloseTo(s.labels.station === 'bay' ? 13 : 7, 10);
    }
  });

  it('uses matching UTC phases, the requested deviation width and at most six seasons', async () => {
    const readings = [999, 999, 999, ...Array.from({ length: 6 }, (_, i) => [i, 100 + i, 200 + i]).flat()];
    const end = start + readings.length * slot - 1;
    const result = await compute("forecast(a, 'seasonal', 2)", [samples(readings)], end);
    expect(result.state).toBe('ready');
    const first = Object.fromEntries(result.series.map(s => [s.name, s.points[0]![1]]));
    expect(first['f1.forecast.estimate']).toBe(2.5);
    expect(first['f1.forecast.lower']).toBeCloseTo(2.5 - 2 * Math.sqrt(3.5), 11);
    expect(first['f1.forecast.upper']).toBeCloseTo(2.5 + 2 * Math.sqrt(3.5), 11);
    expect(result.series.find(s => s.name === 'f1.forecast.estimate')?.points[1]?.[1]).toBe(102.5);
  });

  it('distinguishes empty, stale, sparse phases, unsupported input and two actual seasons', async () => {
    const expr = "forecast(a, 'seasonal', 1)";
    const end = start + values.length * slot - 1;
    expect((await compute(expr, [], end)).state).toBe('empty');
    expect((await compute(expr, [samples(values.slice(0, 3))], start + 3 * slot - 1)).state).toBe('unavailable');
    expect((await compute(expr, [samples(values)], end + 2 * slot)).state).toBe('unavailable');
    const mixed = await compute(expr, [samples([null, 30, 50, 14, 34, 54])], end);
    const line = mixed.series.find(s => s.name === 'f1.forecast.estimate');
    expect(line?.points[0]?.[1]).toBeNull();
    expect(line?.points[1]?.[1]).toBe(32);
    expect((await compute(expr, [{ ...samples(values), histograms: [] }], end)).state).toBe('unavailable');
  });
});

it('trains the ordinary raw row on physical observations and keeps the alias distinct for all bounds', async () => {
  const end = start + 6 * slot - 1;
  const expression = "forecast(a, 'linear', 1)";
  const plan: MetricPlan = {
    version: 1,
    queries: [{ refId: 'a', metric: 'level', groupBy: 'station', aggregation: 'avg' }],
    formulas: [{ id: 'f1', expression, alias: 'Water level' }]
  };
  const reads: boolean[] = [];
  const result = await executeMetricComposition(
    plan,
    (row, actual) => {
      reads.push(Boolean(actual));
      return Promise.resolve({
        refId: row.refId,
        state: 'ready',
        series: actual
          ? [samples([1, 3, 5, 7, 9, 11]), samples([3, 5, 7, 9, 11, 13])]
          : [samples([200, 200, 200, 200, 200, 200])],
        provenance: actual
          ? { datasource: 'greptime-sql', queryMode: 'observations' }
          : { datasource: 'Greptime-promql', queryMode: 'range' }
      } as const);
    },
    undefined,
    { from: start, to: end }
  );
  expect(reads).toEqual([false, true]);
  expect(result.sources[0]?.series[0]?.points[0]?.[1]).toBe(200);
  const output = compositionSeries(result).filter(line => line.refId === 'f1');
  expect(output).toHaveLength(3);
  expect(new Set(output.map(s => s.alias))).toEqual(
    new Set(['Water level.lower', 'Water level.estimate', 'Water level.upper'])
  );
  expect(output.every(s => Math.abs(Number(s.points[0]?.[1]) - 14) < 1e-9)).toBe(true);
});

describe('forecast clocks and evidence', () => {
  it('matches daily and weekly UTC phases across the November clock change', () => {
    const anchor = Date.UTC(2025, 9, 25, 7);
    const day = 86_400_000;
    for (const [seasonality, stride, phases] of [
      ['daily', day / 4, 4],
      ['weekly', day, 7]
    ] as const) {
      const data = samples([]);
      data.points = Array.from({ length: 2 * phases }, (_, i) => [
        anchor + i * stride,
        10 * (i % phases) + Math.floor(i / phases)
      ]);
      const end = anchor + 2 * phases * stride - 1;
      const output = forecastPoints(
        data,
        { algorithm: 'seasonal', deviations: 1, seasonality },
        { from: anchor, to: end },
        stride
      );
      expect(output[0]?.estimate).toBe(0.5);
      expect(output[1]?.estimate).toBe(10.5);
      expect(output[0]?.time).toBe(end + 1);
    }
  });
  it('does not extrapolate unsupported range evaluations or an irregular raw clock', async () => {
    expect((await compute("forecast(a, 'linear', 2)", [samples(values)], start + 6 * slot - 1, 'promql')).state).toBe(
      'unavailable'
    );
    const line = samples(values);
    line.points = [
      [start, 1],
      [start + 1000, 2],
      [start + 6000, 3],
      [start + 13000, 4]
    ];
    expect(forecastPoints(line, { algorithm: 'linear', deviations: 2 }, { from: start, to: start + 13000 })).toEqual(
      []
    );
  });
});

it('keeps representable bounds for small seasonal measurements and a large finite deviation', () => {
  const values = samples([-1e-200, 0, 0, 1e-200, 0, 0]);
  const times = { from: start, to: start + 6 * slot - 1 };
  const result = forecastPoints(
    values,
    { algorithm: 'seasonal', seasonality: 'hourly', deviations: 1.7e308 },
    times,
    slot
  );
  const expected = Math.SQRT2 * 1.7e108;
  expect(result[0]?.upper).toBeTypeOf('number');
  expect(result[0]!.upper! / expected).toBeCloseTo(1, 12);
  expect(result[0]!.lower! / -expected).toBeCloseTo(1, 12);
});

it('projects a multiweek UTC calendar rollup and keeps the final spatial grouping', async () => {
  const day = 86_400_000;
  const series = samples([]);
  series.points = Array.from({ length: 21 }, (_, i) => [start + i * day, i]);
  const row: Partial<MetricQueryRow> = {
    groupBy: 'station,pod',
    rollupPlan: {
      mode: 'calendar',
      unit: 'day',
      timeZone: 'UTC',
      alignment: '00:00',
      aggregation: 'avg',
      layers: [{ kind: 'space', aggregation: 'avg', groupBy: 'station' }]
    }
  };
  for (const [season, expected] of [
    ['daily', 17.5],
    ['weekly', 7]
  ] as const) {
    const result = await compute(
      `forecast(a, 'seasonal', 1, seasonality='${season}')`,
      [series],
      start + 21 * day - 1,
      'rollup',
      row
    );
    expect(result.state).toBe('ready');
    expect(result.series.find(s => s.forecastBand === 'estimate')?.points[0]).toEqual([start + 21 * day, expected]);
  }
});
