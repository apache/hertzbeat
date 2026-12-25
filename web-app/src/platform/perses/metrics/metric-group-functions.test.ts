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

import { describe, expect, it, vi } from 'vitest';
import { parseQueryFormula } from '@/shared/query-context/query-formula';
import { executeMetricComposition } from './metric-composition-executor';
import { parseMetricFormula } from './metric-formula';
import type { MetricPlan, MetricQueryRow } from './metric-plan';
import type { MetricSourceResult } from './metric-composition';
import type { MetricSeries } from './metric-series';

const fixed: MetricQueryRow = {
  refId: 'a',
  metric: 'offset',
  groupBy: 'team,region',
  rollupPlan: { mode: 'fixed', aggregation: 'sum', intervalSeconds: 1 }
};
function series(labels: Record<string, string>, points: Array<[number, number | null]>): MetricSeries {
  return { key: JSON.stringify(labels), name: 'offset', labels, unit: 'By', allowsGaps: true, points };
}
const grouped: MetricSourceResult = {
  refId: 'a',
  state: 'ready',
  provenance: { datasource: 'greptime-sql', queryMode: 'rollup' },
  series: [
    series({ team: 'jade', region: 'east' }, [
      [1000, -2],
      [2000, 0],
      [3000, null],
      [4000, 5]
    ]),
    series({ team: 'jade', region: 'west' }, [
      [1000, 0],
      [2000, 0],
      [3000, null],
      [4000, 3]
    ]),
    series({ team: 'jade' }, [
      [1000, 2],
      [2000, 0],
      [4000, 0]
    ]),
    series({ region: 'west' }, [
      [1000, 0],
      [2000, 0]
    ]),
    series({ team: 'jade', region: 'N/A' }, [
      [1000, 0],
      [2000, 0],
      [4000, 0]
    ])
  ]
};
const names = ['count_nonzero', 'count_nonzero_finite', 'count_not_null', 'exclude_null'];
const loadGroup = () => Promise.resolve(grouped);
function run(
  expressions: string[],
  row = fixed,
  load: (r: MetricQueryRow, obs?: boolean) => Promise<MetricSourceResult> = loadGroup
) {
  const plan: MetricPlan = {
    version: 1,
    queries: [row],
    formulas: expressions.map((expression, i) => ({ id: 'f' + (i + 1), expression }))
  };
  return executeMetricComposition(plan, load);
}
describe('count and group exclusion', () => {
  it.each(names)('accepts %s only as a unary metric function', name => {
    expect(parseMetricFormula(name + '(a)').references).toEqual(['a']);
    expect(() => parseMetricFormula(name + '(a,b)')).toThrow();
    expect(() => parseQueryFormula(name + '(a)')).toThrow();
  });
  it('counts final tag combinations at each timestamp, including measured zeros and negative values', async () => {
    const { formulas } = await run(names.slice(0, 3).map(n => n + '(a)'));
    for (const [i, f] of formulas.entries()) {
      expect(f.state).toBe('ready');
      expect(f.series).toHaveLength(1);
      expect(f.series[0]).toMatchObject({
        labels: {},
        unit: '1',
        points:
          i < 2
            ? [
                [1000, 2],
                [2000, 0],
                [3000, null],
                [4000, 2]
              ]
            : [
                [1000, 5],
                [2000, 5],
                [3000, null],
                [4000, 4]
              ]
      });
    }
  });
  it('drops groups missing any requested dimension and retains a reported literal N/A, numeric zero and gaps', async () => {
    const { formulas } = await run([
      'exclude_null(a)',
      'count_not_null(exclude_null(a))',
      'count_nonzero(exclude_null(a))'
    ]);
    const kept = formulas[0]!.series;
    expect(kept.map(s => s.labels)).toHaveLength(3);
    for (const input of [grouped.series[0]!, grouped.series[1]!, grouped.series[4]!]) {
      expect(kept.find(s => s.labels.region === input.labels.region)).toMatchObject({
        labels: input.labels,
        points: input.points,
        unit: 'By'
      });
    }
    expect(formulas[1]?.series[0]?.points).toEqual([
      [1000, 3],
      [2000, 3],
      [3000, null],
      [4000, 3]
    ]);
    expect(formulas[2]?.series[0]?.points).toEqual([
      [1000, 1],
      [2000, 0],
      [3000, null],
      [4000, 2]
    ]);
  });
  it('coalesces multiple physical streams in one tag group before counting actual irregular submissions', async () => {
    const row = { refId: 'a', metric: 'gauge', groupBy: 'team', aggregation: 'sum' };
    const observed: MetricSourceResult = {
      ...grouped,
      provenance: { datasource: 'greptime-sql', queryMode: 'observations' },
      series: [
        series({ team: 'iris' }, [
          [1100, 2],
          [3400, 0]
        ]),
        series({ team: 'iris' }, [
          [1100, -2],
          [4900, 5]
        ]),
        series({ team: 'jade' }, [
          [1100, -3],
          [4900, 0]
        ])
      ]
    };
    const load = vi.fn((_row: MetricQueryRow, obs?: boolean) =>
      Promise.resolve(obs ? observed : { ...grouped, series: [series({ team: 'iris' }, [[2000, 99]])] })
    );
    const { formulas } = await run(['count_nonzero(a)', 'count_not_null(a)', 'exclude_null(a)'], row, load);
    expect(formulas[0]?.series[0]?.points).toEqual([
      [1100, 1],
      [3400, 0],
      [4900, 1]
    ]);
    expect(formulas[1]?.series[0]?.points).toEqual([
      [1100, 2],
      [3400, 1],
      [4900, 2]
    ]);
    expect(formulas[2]?.series[0]?.points).toEqual([[2000, 99]]);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it('counts all excluded finite inputs as zero on a reported tick and returns empty or failed source states honestly', async () => {
    const { formulas } = await run(['count_not_null(cutoff_min(a,10))']);
    expect(formulas[0]?.series[0]?.points).toEqual([
      [1000, 0],
      [2000, 0],
      [3000, null],
      [4000, 0]
    ]);
    for (const state of ['empty', 'error'] as const) {
      const result = await run(['count_not_null(a)', 'exclude_null(a)'], fixed, () =>
        Promise.resolve({ ...grouped, state, series: [] })
      );
      expect(result.formulas.map(f => f.state)).toEqual(Array(2).fill(state === 'empty' ? 'empty' : 'unavailable'));
    }
  });
  it('keeps ungrouped input and returns no groups when every tuple lacks a requested tag', async () => {
    const frame = {
      ...grouped,
      series: [
        series({}, [
          [1000, 0],
          [4000, -2]
        ])
      ]
    };
    const empty = await run(['exclude_null(a)'], fixed, () => Promise.resolve(frame));
    expect(empty.formulas[0]).toMatchObject({ state: 'empty', series: [] });
    const kept = await run(['exclude_null(a)', 'count_nonzero(a)'], { ...fixed, groupBy: '' }, () =>
      Promise.resolve(frame)
    );
    expect(kept.formulas[0]?.series[0]?.points).toEqual(frame.series[0]?.points);
    expect(kept.formulas[1]?.series[0]?.points).toEqual([
      [1000, 0],
      [4000, 1]
    ]);
  });
});

it('uses the grouping after nested spatial rollup and preserves an explicitly reported N/A value', async () => {
  const row: MetricQueryRow = {
    ...fixed,
    groupBy: 'team,region,host',
    rollupPlan: {
      mode: 'fixed',
      aggregation: 'sum',
      intervalSeconds: 1,
      layers: [{ kind: 'space', aggregation: 'sum', groupBy: 'team,region' }]
    }
  };
  const { formulas } = await run(['exclude_null(a)', 'count_not_null(exclude_null(a))'], row);
  expect(formulas[0]?.series.map(s => s.labels.region).sort()).toEqual(['N/A', 'east', 'west']);
  expect(formulas[1]?.series[0]?.points[0]).toEqual([1000, 3]);
});

it('counts a reported non-finite evaluation as zero and preserves the ordinary query timeline for group exclusion', async () => {
  const data: MetricSourceResult = {
    ...grouped,
    provenance: { datasource: 'Greptime-promql', queryMode: 'promql' },
    series: [
      series({ host: 'one' }, [
        [1000, null],
        [2000, -2]
      ])
    ]
  };
  const { formulas } = await run(
    ['count_not_null(a)', 'count_nonzero(a)', 'clamp_min(exclude_null(a),3)'],
    { refId: 'a', metric: 'offset', groupBy: 'host', temporalAggregation: 'rate' },
    () => Promise.resolve(data)
  );
  expect(formulas[0]?.series[0]?.points).toEqual([
    [1000, 0],
    [2000, 1]
  ]);
  expect(formulas[1]?.series[0]?.points).toEqual([
    [1000, 0],
    [2000, 1]
  ]);
  expect(formulas[2]?.series[0]?.points).toEqual([
    [1000, 3],
    [2000, 3]
  ]);
});

it('binds historical grouped submissions through count and exclusion before lowering time comparisons', async () => {
  const calls: Array<[number, boolean]> = [];
  const load = (r: MetricQueryRow, obs?: boolean) => {
    calls.push([r.timeShiftSeconds ?? 0, !!obs]);
    return Promise.resolve({
      ...grouped,
      refId: r.refId,
      provenance: { datasource: 'greptime-sql', queryMode: obs ? 'observations' : 'raw' },
      series: obs ? grouped.series : []
    });
  };
  const { formulas } = await run(
    ['hour_before(count_nonzero(a))', 'count_not_null(exclude_null(timeshift(a,-3600)))'],
    { refId: 'a', metric: 'offset', groupBy: 'team,region' },
    load
  );
  expect(calls).toEqual([
    [0, false],
    [3600, false],
    [3600, true]
  ]);
  expect(formulas[0]?.series[0]?.points[0]).toEqual([1000, 2]);
  expect(formulas[1]?.series[0]?.points[0]).toEqual([1000, 3]);
});

it('keeps a filtered histogram intact and rejects counting a histogram as a finite scalar', async () => {
  const histograms = [
    { timestamp: 1000, histogram: { count: 3, sum: '4', buckets: [{ rule: 0, lower: '0', upper: '4', count: 3 }] } }
  ];
  const data = { ...grouped, series: [{ ...grouped.series[0]!, histograms, histogramUnit: 'ms' }] };
  const { formulas } = await run(['exclude_null(a)', 'count_not_null(a)'], fixed, () => Promise.resolve(data));
  expect(formulas[0]?.series[0]?.histograms).toEqual(histograms);
  expect(formulas[1]).toMatchObject({ state: 'unavailable', reason: 'samples' });
});

it('retains the reported cutoff and genuine gap semantics when exclude_null wraps a composed operand', async () => {
  const { formulas } = await run([
    'count_not_null(exclude_null(cutoff_min(a,999)))',
    'clamp_min(exclude_null(cutoff_min(a,999)),3)'
  ]);
  expect(formulas[0]?.series[0]?.points).toEqual([
    [1000, 0],
    [2000, 0],
    [3000, null],
    [4000, 0]
  ]);
  expect(formulas[1]?.series.find(s => s.labels.region === 'east')?.points).toEqual([
    [1000, 3],
    [2000, 3],
    [3000, null],
    [4000, 3]
  ]);
});

it('preserves per-stream deltas when excluding incomplete tag tuples inside a rate', async () => {
  const observations: MetricSourceResult = {
    ...grouped,
    provenance: { datasource: 'greptime-sql', queryMode: 'observations' },
    series: [
      series({ team: 'iris' }, [
        [1000, 10],
        [4000, 13]
      ]),
      series({ team: 'iris' }, [
        [2000, 80],
        [4000, 86]
      ]),
      series({}, [
        [1500, 5],
        [4000, 1]
      ])
    ]
  };
  const { formulas } = await run(
    ['diff(exclude_null(a))', 'count_not_null(diff(exclude_null(a)))'],
    { refId: 'a', metric: 'offset', groupBy: 'team', aggregation: 'sum' },
    (_row, observed) => Promise.resolve(observed ? observations : grouped)
  );
  expect(formulas[0]?.series).toHaveLength(1);
  expect(formulas[0]?.series[0]).toMatchObject({
    labels: { team: 'iris' },
    points: [
      [1000, null],
      [2000, null],
      [4000, 9]
    ]
  });
  expect(formulas[1]?.series[0]?.points).toEqual([
    [1000, null],
    [2000, null],
    [4000, 1]
  ]);
});

it('matches authored resource grouping aliases to their wire keys and preserves literal colon labels', async () => {
  const data = {
    ...grouped,
    series: [
      series({ host_name: 'box', service_name: 'api', 'resource:zone': 'west' }, [[1000, 0]]),
      series({ service_name: 'api', 'resource:zone': 'west' }, [[1000, 9]]),
      series({ host_name: 'box', service_name: 'api', zone: 'west' }, [[1000, 7]])
    ]
  };
  const row = { ...fixed, groupBy: 'resource:HOST.NAME,service.name,resource:zone,__name__' };
  const { formulas } = await run(['exclude_null(a)', 'count_not_null(exclude_null(a))'], row, () =>
    Promise.resolve(data)
  );
  expect(formulas[0]?.series).toHaveLength(1);
  expect(formulas[0]?.series[0]).toMatchObject({ labels: data.series[0]!.labels, points: [[1000, 0]] });
  expect(formulas[1]?.series[0]?.points).toEqual([[1000, 1]]);
});
