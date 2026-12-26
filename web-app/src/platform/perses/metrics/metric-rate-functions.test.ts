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
import type { MetricSourceResult } from './metric-composition';
import { executeMetricComposition } from './metric-composition-executor';
import { parseQueryFormula } from '@/shared/query-context/query-formula';
import { evaluateMetricComposition } from './metric-evaluation';
import type { MetricQueryRow } from './metric-plan';

const source: MetricSourceResult = {
  refId: 'a',
  state: 'ready',
  series: [
    {
      key: 'east',
      name: 'level',
      labels: { host: 'east' },
      unit: 'By',
      points: [
        [1000, 8],
        [3500, 13],
        [7500, 3],
        [8500, 3],
        [12500, 0]
      ]
    },
    {
      key: 'west',
      name: 'level',
      labels: { host: 'west' },
      unit: 'By',
      points: [
        [2000, 1],
        [3500, 4],
        [8500, 14]
      ]
    }
  ]
};
function run(expression: string, row: Partial<MetricQueryRow> = {}, input = source) {
  return evaluateMetricComposition(
    {
      version: 1,
      queries: [{ refId: 'a', metric: 'level', groupBy: 'host', ...row }],
      formulas: [{ id: 'f1', expression }]
    },
    [input]
  )[0]!;
}
it.each([
  ['per_second', 'By/s', [null, 2, -2.5, 0, -0.75]],
  ['per_minute', 'By/min', [null, 120, -150, 0, -45]],
  ['per_hour', 'By/h', [null, 7200, -9000, 0, -2700]],
  ['diff', 'By', [null, 5, -10, 0, -3]],
  ['monotonic_diff', 'By', [null, 5, null, null, null]],
  ['derivative', 'By/s', [null, 2, -2.5, 0, -0.75]]
] as const)('computes %s on the two actual consecutive samples', (fn, unit, want) => {
  const result = run(fn + '(a)');
  expect(result.state).toBe('ready');
  expect(result.series[0]?.unit).toBe(unit);
  expect(result.series[0]?.points.map(p => p[1])).toEqual(want);
});
it('combines submitted timestamps across groups into one dt series', () => {
  const result = run('dt(a)');
  expect(result.series).toHaveLength(1);
  expect(result.series[0]).toMatchObject({
    labels: {},
    unit: 's',
    points: [
      [1000, null],
      [2000, 1],
      [3500, 1.5],
      [7500, 4],
      [8500, 1],
      [12500, 4]
    ]
  });
});

it.each([
  ['per_second', null, null],
  ['derivative', null, null],
  ['per_minute', 30 * Number.MIN_VALUE, -30 * Number.MIN_VALUE],
  ['per_hour', 1800 * Number.MIN_VALUE, -1800 * Number.MIN_VALUE]
] as const)(
  'rounds the observed change to the output unit of %s and preserves a true zero',
  (fn, increase, decrease) => {
    const input = {
      ...source,
      series: [
        {
          ...source.series[0]!,
          points: [
            [1000, 0],
            [3000, Number.MIN_VALUE],
            [5000, 0],
            [7000, 0]
          ]
        }
      ]
    };
    expect(run(fn + '(a)', {}, input).series[0]?.points).toEqual([
      [1000, null],
      [3000, increase],
      [5000, decrease],
      [7000, 0]
    ]);
  }
);

it.each([
  [2000.5, Number.MIN_VALUE],
  [Number.MAX_SAFE_INTEGER + 1, 2 ** -1022]
])('leaves an unsupported %s millisecond interval as a gap', (elapsed, sample) => {
  const input = {
    ...source,
    series: [
      {
        ...source.series[0]!,
        points: [
          [0, 0],
          [elapsed, sample]
        ]
      }
    ]
  };
  expect(run('per_minute(a)', {}, input).series[0]?.points).toEqual([
    [0, null],
    [elapsed, null]
  ]);
  for (const operation of ['diff', 'monotonic_diff']) {
    expect(run(operation + '(a)', {}, input).series[0]?.points).toContainEqual([elapsed, sample]);
  }
});

it('rounds in minutes when the per-second intermediate rounds up to the smallest normal value', () => {
  const normal = 2 ** -1022;
  const input = {
    ...source,
    series: [
      {
        ...source.series[0]!,
        points: [
          [1000, 0],
          [3000, 2 * normal - Number.MIN_VALUE]
        ]
      }
    ]
  };
  const belowSixty = 60 * normal - 32 * Number.MIN_VALUE;
  expect(run('per_minute(a)', {}, input).series[0]?.points).toContainEqual([3000, belowSixty]);
});

it.each([
  ['per_second', 1, 2 ** -1022],
  ['derivative', 1, 2 ** -1022],
  ['per_minute', 60, 60 * 2 ** -1022 + 32 * Number.MIN_VALUE],
  ['per_hour', 3600, 3600 * 2 ** -1022 + 2048 * Number.MIN_VALUE]
] as const)('rounds the measured 141 ms interval once for %s', (fn, period, boundary) => {
  const rise = 635_007_547_459_240 * Number.MIN_VALUE;
  const input = {
    ...source,
    series: [
      {
        ...source.series[0]!,
        points: [
          [1000, 0],
          [1141, rise],
          [1282, 0]
        ]
      },
      {
        ...source.series[1]!,
        points: [
          [1000, 0],
          [1141, 141],
          [1282, 0]
        ]
      }
    ]
  };
  const [tiny, ordinary] = run(fn + '(a)', {}, input).series;
  expect(tiny?.points).toEqual([
    [1000, null],
    [1141, boundary],
    [1282, -boundary]
  ]);
  expect(ordinary?.points).toEqual([
    [1000, null],
    [1141, 1000 * period],
    [1282, -1000 * period]
  ]);
});

it('rounds a scaled integer change beyond the safe integer range after division', () => {
  const input = {
    ...source,
    series: [
      {
        ...source.series[0]!,
        points: [
          [0, 0],
          [141, 2 ** 43 + 1]
        ]
      }
    ]
  };
  expect(run('per_minute(a)', {}, input).series[0]?.points).toContainEqual([141, 3_743_018_307_322_978.5]);
});

it('uses the configured bucket duration for the first and non-adjacent throughput values', () => {
  const one = {
    ...source,
    series: [
      {
        ...source.series[0]!,
        points: [
          [60000, 90],
          [180000, 0],
          [240000, 30]
        ]
      }
    ]
  };
  const result = run('throughput(a)', { rollupPlan: { mode: 'fixed', aggregation: 'sum', intervalSeconds: 60 } }, one);
  expect(result.series[0]).toMatchObject({
    unit: 'By/s',
    points: [
      [60000, 1.5],
      [180000, 0],
      [240000, 0.5]
    ]
  });
  expect(run('throughput(a)', { step: '60' }, one)).toMatchObject({ state: 'unavailable', reason: 'bucket' });
});

it('loads the submitted frames once and retains each stream until differencing', async () => {
  const physical = {
    ...source,
    provenance: { datasource: 'greptime-sql', queryMode: 'observations' },
    series: source.series.map(s => ({ ...s, labels: { team: 'one' } }))
  };
  const shown = {
    ...source,
    series: [
      {
        ...source.series[0]!,
        labels: { team: 'one' },
        points: [
          [1000, 100],
          [3500, 200]
        ]
      }
    ]
  };
  const load = vi.fn((_row: MetricQueryRow, observations?: boolean) =>
    Promise.resolve(observations ? physical : shown)
  );
  const data = await executeMetricComposition(
    {
      version: 1,
      queries: [{ refId: 'a', metric: 'level', groupBy: 'team', aggregation: 'sum' }],
      formulas: [
        { id: 'f1', expression: 'diff(a)' },
        { id: 'f2', expression: 'abs(per_second(a))' },
        { id: 'f3', expression: 'dt(a)' },
        { id: 'f4', expression: 'diff(abs(a))' }
      ]
    },
    load
  );
  expect(load).toHaveBeenCalledTimes(2);
  expect(data.sources).toEqual([shown]);
  expect(data.formulas[0]?.series[0]?.points).toEqual([
    [1000, null],
    [2000, null],
    [3500, 8],
    [7500, -10],
    [8500, 10],
    [12500, -3]
  ]);
  expect(data.formulas[1]?.series[0]?.points).toContainEqual([3500, 4]);
  expect(data.formulas[2]?.series[0]?.points).toContainEqual([3500, 1.5]);
  expect(data.formulas[3]?.series).toMatchObject([{ points: data.formulas[0]?.series[0]?.points }]);
});

it('uses the moving window width, the final fixed layer, and actual civil-day edges', () => {
  const start = Date.UTC(2025, 2, 9, 5),
    next = start + 23 * 3600000;
  const series = {
    ...source.series[0]!,
    bucketEdges: [start, next, next + 86400000],
    points: [
      [start, 82800],
      [next, 172800]
    ]
  };
  const value = { ...source, series: [series] };
  expect(
    run(
      'throughput(a)',
      {
        rollupPlan: {
          mode: 'calendar',
          aggregation: 'sum',
          unit: 'day',
          timeZone: 'America/New_York',
          alignment: '00:00'
        }
      },
      value
    ).series[0]?.points
  ).toEqual([
    [start, 1],
    [next, 2]
  ]);
  expect(
    run(
      'throughput(dt(a))',
      {
        rollupPlan: {
          mode: 'calendar',
          aggregation: 'sum',
          unit: 'day',
          timeZone: 'America/New_York',
          alignment: '00:00'
        }
      },
      value
    ).series[0]?.points
  ).toEqual([
    [start, null],
    [next, 23 / 24]
  ]);
  const one = { ...source, series: [{ ...series, points: [[60000, 120]] }] };
  expect(
    run('throughput(a)', { rollupPlan: { mode: 'moving', aggregation: 'sum', intervalSeconds: 120 }, step: '30' }, one)
      .series[0]?.points
  ).toEqual([[60000, 1]]);
  expect(
    run(
      'throughput(a)',
      {
        rollupPlan: {
          mode: 'fixed',
          aggregation: 'sum',
          intervalSeconds: 10,
          layers: [{ kind: 'time', aggregation: 'sum', intervalSeconds: 60 }]
        }
      },
      one
    ).series[0]?.points
  ).toEqual([[60000, 2]]);
  expect(run('throughput(a)', { rollup: { aggregation: 'avg', intervalSeconds: 120 } }, one).series[0]?.points).toEqual(
    [[60000, 1]]
  );
});

it('keeps unknown units absent and rate functions out of the log dialect', () => {
  const value = { ...source, series: source.series.map(s => ({ ...s, unit: undefined })) };
  expect(run('per_minute(a)', {}, value).series[0]?.unit).toBeUndefined();
  expect(run('dt(a)', {}, value).series[0]?.unit).toBe('s');
  expect(() => parseQueryFormula('per_hour(a)')).toThrow();
});

it('leaves the formula unavailable when a native population cannot be read in full', async () => {
  const result = await executeMetricComposition(
    { version: 1, queries: [{ refId: 'a', metric: 'level' }], formulas: [{ id: 'f1', expression: 'diff(a)' }] },
    (_row, obs) => Promise.resolve(obs ? { ...source, state: 'error' as const, series: [] } : source)
  );
  expect(result.formulas[0]).toMatchObject({ state: 'unavailable', series: [] });
});

it('does not infer submitted timestamps or pre-group differences from a legacy PromQL result', () => {
  const row = { rollup: { aggregation: 'sum' as const, intervalSeconds: 60 } };
  const data = { ...source, provenance: { datasource: 'Greptime-promql', queryMode: 'promql' } };
  for (const op of ['dt', 'diff', 'monotonic_diff']) expect(run(op + '(a)', row, data).state).toBe('unavailable');
});

it('rejects a substituted PromQL grid for a submitted-point request', async () => {
  const plan = {
    version: 1 as const,
    queries: [{ refId: 'a', metric: 'level' }],
    formulas: [{ id: 'f1', expression: 'dt(a)' }]
  };
  const grid = { ...source, provenance: { datasource: 'Greptime-promql', queryMode: 'promql' } };
  expect((await executeMetricComposition(plan, () => Promise.resolve(grid))).formulas[0]).toMatchObject({
    state: 'unavailable',
    reason: 'source'
  });
});

it('uses the same submitted timeline for outer operands while keeping a separate ordinary formula on its grid', async () => {
  const native = { ...source, provenance: { datasource: 'greptime-sql', queryMode: 'observations' } };
  const grid = {
    ...source,
    series: [
      {
        ...source.series[0]!,
        points: [
          [1000, 50],
          [4000, 100]
        ]
      }
    ]
  };
  const plan = {
    version: 1 as const,
    queries: [
      { refId: 'a', metric: 'bytes', groupBy: 'host' },
      { refId: 'b', metric: 'other', groupBy: 'host' }
    ],
    formulas: [
      { id: 'f1', expression: 'diff(a) / a' },
      { id: 'f2', expression: 'diff(a) / b' },
      { id: 'f3', expression: 'abs(b)' }
    ]
  };
  const load = vi.fn((row: MetricQueryRow, observations?: boolean) =>
    Promise.resolve({ ...(observations ? native : grid), refId: row.refId })
  );
  const result = await executeMetricComposition(plan, load);
  expect(result.formulas[0]?.series[0]?.points).toContainEqual([3500, 5 / 13]);
  expect(result.formulas[1]?.series[0]?.points).toContainEqual([3500, 5 / 13]);
  expect(result.formulas[2]?.series[0]?.points).toEqual([
    [1000, 50],
    [4000, 100]
  ]);
  expect(load.mock.calls.filter(([, observations]) => observations)).toHaveLength(2);
});

it('keeps an authored throughput operand on its bucket source beside a submitted-point rate', async () => {
  const row = { metric: 'bytes', groupBy: 'host' };
  const bucket = {
    ...source,
    series: [
      {
        ...source.series[0]!,
        points: [
          [0, 90],
          [60000, 180]
        ]
      }
    ]
  };
  const observations = {
    ...source,
    series: [
      {
        ...source.series[0]!,
        points: [
          [1000, 8],
          [60000, 13]
        ]
      }
    ],
    provenance: { datasource: 'greptime-sql', queryMode: 'observations' }
  };
  const load = vi.fn((query: MetricQueryRow, observed?: boolean) =>
    Promise.resolve({ ...(observed ? observations : bucket), refId: query.refId })
  );
  const result = await executeMetricComposition(
    {
      version: 1,
      queries: [
        { ...row, refId: 'a' },
        { ...row, refId: 'b', rollupPlan: { mode: 'fixed', aggregation: 'sum', intervalSeconds: 60 } }
      ],
      formulas: [{ id: 'f1', expression: 'diff(a) / throughput(b)' }]
    },
    load
  );
  expect(result.formulas[0]?.series[0]?.points).toContainEqual([60000, 5 / 3]);
  expect(load.mock.calls.filter(([, observed]) => observed).map(([query]) => query.refId)).toEqual(['a']);
});

it('matches a rate to its final team grouping after an authored host-to-team spatial rollup', () => {
  const stream = {
    ...source.series[0]!,
    labels: { host: 'east', team: 'iris' },
    points: [
      [1000, 8],
      [2000, 13]
    ]
  };
  const team = {
    ...stream,
    labels: { team: 'iris' },
    points: [
      [1000, 5],
      [2000, 10]
    ]
  };
  const byTeam = evaluateMetricComposition(
    {
      version: 1,
      queries: [
        {
          refId: 'a',
          metric: 'bytes',
          groupBy: 'host,team',
          rollupPlan: {
            mode: 'fixed',
            aggregation: 'sum',
            intervalSeconds: 1,
            layers: [{ kind: 'space', aggregation: 'sum', groupBy: 'team' }]
          }
        },
        { refId: 'b', metric: 'total', groupBy: 'team' },
        { refId: 'c', metric: 'hosts', groupBy: 'host' }
      ],
      formulas: [
        { id: 'f1', expression: 'diff(a) / b' },
        { id: 'f2', expression: 'diff(a) / c' }
      ]
    },
    [
      { ...source, series: [stream] },
      { ...source, refId: 'b', series: [team] },
      { ...source, refId: 'c', series: [{ ...team, labels: { host: 'east' } }] }
    ]
  );
  expect(byTeam[0]?.series[0]).toMatchObject({
    labels: { team: 'iris' },
    points: [
      [1000, null],
      [2000, 0.5]
    ]
  });
  expect(byTeam[1]).toMatchObject({ state: 'unavailable', reason: 'grouping' });
});
