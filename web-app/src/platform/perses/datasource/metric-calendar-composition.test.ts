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
import { queryMetricComposition } from './hertzbeat-metric-composition';
import type { HertzBeatMetricCompositionQuery } from './hertzbeat-query-contract';

it('reopens the same local hour on both sides of a clock change and projects only the matching source instants', async () => {
  const start = Date.parse('2026-11-01T05:30Z');
  const query: HertzBeatMetricCompositionQuery = {
    signal: 'metrics',
    queryKind: 'composition',
    context: { serviceName: 'checkout' },
    timeWindow: { from: start, to: start + 3_600_000 },
    plan: {
      version: 1,
      queries: [{ refId: 'a', metric: 'queue', groupBy: 'team', step: '30' }],
      formulas: [
        { id: 'f1', expression: 'calendar_shift(a,"-1d","America/New_York")' },
        { id: 'f2', expression: 'a - calendar_shift(a,"-1d","America/New_York")' }
      ]
    }
  };
  const shifts: number[] = [];
  const result = await queryMetricComposition(query, source => {
    const offset = (start - source.timeWindow.from) / 1000;
    shifts.push(offset);
    const values = [0, 1, 2].map(i => ({ timestamp: source.timeWindow.from + i * 1800000, value: offset + i }));
    return Promise.resolve({
      state: 'ready',
      truncated: false,
      data: {
        source: 'greptime',
        timeWindow: source.timeWindow,
        series: [{ key: 'wire', name: 'queue', unit: 'ms', labels: { team: 'blue' }, points: values }]
      }
    });
  });
  expect(shifts).toEqual([0, 86400, 90000]);
  expect(result).toMatchObject({
    state: 'ready',
    data: {
      sources: [{ refId: 'a' }],
      formulas: [
        {
          state: 'ready',
          series: [
            {
              unit: 'ms',
              labels: { team: 'blue' },
              points: [
                [start, 86400],
                [start + 1800000, 90001],
                [start + 3600000, 90002]
              ]
            }
          ]
        },
        {
          state: 'ready',
          series: [
            {
              points: [
                [start, -86400],
                [start + 1800000, -90000],
                [start + 3600000, -90000]
              ]
            }
          ]
        }
      ]
    }
  });
});

it('evaluates a running sum once on the historical timeline when the same local hour is displayed twice', async () => {
  const start = Date.parse('2026-11-01T05:00Z');
  const history = start - 86_400_000;
  const query: HertzBeatMetricCompositionQuery = {
    signal: 'metrics',
    queryKind: 'composition',
    timeWindow: { from: start, to: start + 5_400_000 },
    plan: {
      version: 1,
      queries: [{ refId: 'a', metric: 'queue', groupBy: 'team', step: '1800' }],
      formulas: [{ id: 'f1', expression: 'calendar_shift(cumsum(a), "-1d", "America/New_York")' }]
    }
  };
  const points = [1, 2, 4, 8].map((value, i) => ({ timestamp: history - 3_600_000 + i * 1_800_000, value }));
  const result = await queryMetricComposition(query, source =>
    Promise.resolve({
      state: 'ready',
      truncated: false,
      data: {
        source: 'greptime',
        timeWindow: source.timeWindow,
        series: [
          {
            key: 'one',
            name: 'queue',
            unit: 'ms',
            labels: { team: 'iris' },
            points: points.filter(p => p.timestamp >= source.timeWindow.from && p.timestamp <= source.timeWindow.to)
          }
        ]
      }
    })
  );
  expect(result).toMatchObject({
    state: 'ready',
    data: {
      formulas: [
        {
          state: 'ready',
          series: [
            {
              points: [
                [start, 4],
                [start + 1_800_000, 12],
                [start + 3_600_000, 4],
                [start + 5_400_000, 12]
              ]
            }
          ]
        }
      ]
    }
  });
});
it('keeps actual stream identity across a repeated hour and evaluates inner and outer differences on their own clocks', async () => {
  const start = Date.parse('2026-11-01T05:00Z'),
    cadence = 900000,
    prior = start - 86_400_000;
  const shift = 'calendar_shift(a,"-1d","America/New_York")';
  const query: HertzBeatMetricCompositionQuery = {
    signal: 'metrics',
    queryKind: 'composition',
    timeWindow: { from: start, to: start + 7 * cadence },
    plan: {
      version: 1,
      queries: [{ refId: 'a', metric: 'queue', groupBy: 'team', aggregation: 'sum', step: '900' }],
      formulas: [
        { id: 'f1', expression: 'diff(' + shift + ')' },
        { id: 'f2', expression: shift.replace('(a,', '(diff(a),') }
      ]
    }
  };
  const streams = [
    {
      id: 'east',
      points: [
        [0, 2],
        [1, 6],
        [2, 4]
      ]
    },
    {
      id: 'west',
      points: [
        [0, 10],
        [2, 10],
        [3, 2]
      ]
    }
  ];
  const reads: number[] = [];
  const result = await queryMetricComposition(query, q => {
    const observed = q.metric.temporalAggregation === 'rollup_samples:raw';
    if (observed) reads.push(q.timeWindow.from);
    const raw = streams.map(s => ({
      key: s.id,
      name: 'queue',
      streamId: s.id,
      unit: 'By',
      labels: { team: 'blue' },
      points: s.points
        .map(([i, v]) => ({ timestamp: prior + i! * cadence, value: v! }))
        .filter(p => p.timestamp >= q.timeWindow.from && p.timestamp <= q.timeWindow.to)
    }));
    if (q.timeWindow.from < prior) raw.reverse();
    const grid = {
      key: 'grid',
      name: 'queue',
      unit: 'By',
      labels: { team: 'blue' },
      points: Array.from({ length: 8 }, (_, i) => ({ timestamp: q.timeWindow.from + i * cadence, value: 999 }))
    };
    return Promise.resolve({
      state: 'ready',
      truncated: false,
      data: {
        timeWindow: q.timeWindow,
        source: observed ? 'greptime-sql' : 'greptime',
        ...(observed && { provenance: { queryMode: 'observations' as const } }),
        series: observed ? raw : [grid]
      }
    });
  });
  expect(reads).toEqual([prior, prior - 3600000]);
  expect(result.state).toBe('ready');
  if (result.state !== 'ready') throw new Error('missing composition');
  expect(result.data.formulas.map(f => f.series[0]?.points)).toEqual(
    [
      [null, 4, -2, -8, 6, 4, -2, -8],
      [null, 4, -2, -8, null, 4, -2, -8]
    ].map(values => values.map((v, i) => [start + i * cadence, v]))
  );
});

it('preserves real zeroes and does not clamp a missing local hour into an observation', async () => {
  const start = Date.parse('2026-03-09T05:30Z'),
    step = 1800000;
  const expr = 'calendar_shift(a,"-1d","America/New_York")';
  const query: HertzBeatMetricCompositionQuery = {
    signal: 'metrics',
    queryKind: 'composition',
    timeWindow: { from: start, to: start + 4 * step },
    plan: {
      version: 1,
      queries: [{ refId: 'a', metric: 'queue', step: '1800' }],
      formulas: [
        { id: 'f1', expression: 'clamp_min(' + expr + ',0)' },
        { id: 'f2', expression: 'a-' + expr }
      ]
    }
  };
  const result = await queryMetricComposition(query, q =>
    Promise.resolve({
      state: 'ready',
      truncated: false,
      data: {
        timeWindow: q.timeWindow,
        source: 'greptime',
        series: [
          {
            key: 'q',
            name: 'queue',
            labels: {},
            unit: 'ms',
            points: Array.from({ length: 5 }, (_, i) => ({
              timestamp: q.timeWindow.from + i * step,
              value: i === 0 ? 0 : 8
            }))
          }
        ]
      }
    })
  );
  if (result.state !== 'ready') throw new Error('missing composition');
  expect(result.data.formulas[0]?.series[0]?.points).toEqual([
    [start, 0],
    [start + step, null],
    [start + 3 * step, 8],
    [start + 4 * step, 8]
  ]);
  expect(result.data.formulas[1]?.series[0]?.points).toEqual([
    [start, 0],
    [start + step, null],
    [start + 2 * step, null],
    [start + 3 * step, 0],
    [start + 4 * step, 0]
  ]);
});
it('keeps a scalar count without team labels after calendar projection and matches it to the present count', async () => {
  const from = Date.parse('2026-11-01T05:00Z'),
    to = from + 5_400_000;
  const expr = 'calendar_shift(count_nonzero(a),"-1d","America/New_York")+count_nonzero(a)';
  const q: HertzBeatMetricCompositionQuery = {
    signal: 'metrics',
    queryKind: 'composition',
    timeWindow: { from, to },
    plan: {
      version: 1,
      queries: [{ refId: 'a', metric: 'queue', groupBy: 'team' }],
      formulas: [{ id: 'f1', expression: expr }]
    }
  };
  const result = await queryMetricComposition(q, source => {
    const observations = source.metric.temporalAggregation === 'rollup_samples:raw';
    const data = {
      source: observations ? 'greptime-sql' : 'greptime',
      ...(observations && { provenance: { queryMode: 'observations' as const } }),
      timeWindow: source.timeWindow,
      series: ['iris', 'jade'].map(id => ({
        key: id,
        name: 'queue',
        streamId: id,
        unit: '1',
        labels: { team: id },
        points: [0, 1, 2, 3].map(i => ({ timestamp: source.timeWindow.from + i * 1_800_000, value: 3 }))
      }))
    };
    return Promise.resolve({ state: 'ready', truncated: false, data });
  });
  expect(result).toMatchObject({
    state: 'ready',
    data: {
      formulas: [
        {
          state: 'ready',
          series: [{ labels: {}, unit: '1', points: [0, 1, 2, 3].map(i => [from + i * 1_800_000, 4]) }]
        }
      ]
    }
  });
});

it.each([
  { operand: 'a', distribution: false, missingId: true, certified: true },
  { operand: 'abs(a)', distribution: true, missingId: false, certified: true },
  { operand: 'a', distribution: false, missingId: false, certified: false }
])('keeps the source when its historical samples are unusable ($operand, certified=$certified)', async test => {
  const from = Date.parse('2026-11-01T05:00Z');
  const query: HertzBeatMetricCompositionQuery = {
    signal: 'metrics',
    queryKind: 'composition',
    timeWindow: { from, to: from + 5_400_000 },
    plan: {
      version: 1,
      queries: [{ refId: 'a', metric: 'queue', groupBy: 'team' }],
      formulas: [
        { id: 'f1', expression: 'diff(calendar_shift(' + test.operand + ',"-1d","America/New_York"))' },
        { id: 'f2', expression: 'calendar_shift(a,"-1d","America/New_York")' }
      ]
    }
  };
  const result = await queryMetricComposition(query, source => {
    const observations = source.metric.temporalAggregation === 'rollup_samples:raw';
    const points = [0, 1, 2, 3].map(i => ({ timestamp: source.timeWindow.from + i * 1_800_000, value: 5 }));
    const histogram = { count: 5, sum: '20', buckets: [] };
    const series = [
      {
        key: 'frame-0',
        name: 'queue',
        labels: { team: 'east' },
        points,
        ...(!test.missingId && { streamId: 'stable' }),
        ...(test.distribution && {
          histograms: points.map(({ timestamp }) => ({ timestamp, histogram })),
          histogramUnit: 'ms'
        })
      }
    ];
    return Promise.resolve({
      state: 'ready',
      truncated: false,
      data: {
        timeWindow: source.timeWindow,
        source: observations ? 'greptime-sql' : 'greptime',
        ...(observations && test.certified && { provenance: { queryMode: 'observations' as const } }),
        series
      }
    });
  });
  expect(result).toMatchObject({
    state: 'ready',
    data: { formulas: [{ state: 'unavailable', series: [] }, { state: 'ready' }] }
  });
});
