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
import { projectCalendarSegments } from './metric-calendar-projection';
import { prepareMetricComparisons } from './metric-comparison-plan';
import { metricRollupControlSchema, metricTemporalControl } from './metric-plan';

it('plans a distinct observation-backed source and reuses equivalent interpolation in arithmetic', () => {
  const plan = {
    version: 1 as const,
    queries: [{ refId: 'a', metric: 'bytes', groupBy: 'team', step: '60' }],
    formulas: [
      { id: 'f1', expression: "fill(a, 'linear', 300)" },
      { id: 'f2', expression: '2 * a.fill(linear)' },
      { id: 'f3', expression: 'default_zero(a.fill(null))' }
    ]
  };
  const resolved = prepareMetricComparisons(plan, { from: 1000, to: 601000 });
  expect(resolved.sourceBatches).toHaveLength(1);
  const rows = resolved.sourceBatches[0]!;
  expect(rows.map(metricTemporalControl)).toEqual([
    undefined,
    'rollup_interpolation_v1:fill:linear:300:raw',
    'rollup_interpolation_v1:default_zero:null:300:raw'
  ]);
  expect(rows.map(row => row.groupBy)).toEqual(['team', 'team', 'team']);
});
it('accepts the four documented methods and the bounded literal seconds only in the metrics grammar', () => {
  for (const method of ['linear', 'last', 'zero', 'null']) {
    for (const expression of [`a.fill(${method},600)`, `fill(b, "${method}")`]) {
      expect(parseQueryFormula(expression, 'metrics').references).toHaveLength(1);
      expect(() => parseQueryFormula(expression)).toThrow();
    }
  }
  for (const bad of ["fill(a,'linear',601)", "fill(a,'previous')", 'a.fill(zero,-1)', "fill(a,'last',2.5)"])
    expect(() => parseQueryFormula(bad, 'metrics')).toThrow();
});

it('an ordinary hold cannot supply a certified interpolation and a reported zero keeps its origin', async () => {
  const plan = {
    version: 1 as const,
    queries: [{ refId: 'a', metric: 'bytes' }],
    formulas: [{ id: 'f1', expression: 'default_zero(a)' }]
  };
  const point = { key: 'source', name: 'bytes', labels: {}, points: [[1000, 0]] };
  const raw = () =>
    Promise.resolve({
      refId: 'a',
      state: 'ready' as const,
      series: [point],
      provenance: { datasource: 'Greptime-promql', queryMode: 'promql' }
    });
  const first = await executeMetricComposition(plan, row => raw().then(result => ({ ...result, refId: row.refId })));
  expect(first.sources[0]?.state).toBe('ready');
  expect(first.formulas[0]?.state).toBe('unavailable');
  const second = await executeMetricComposition(plan, row =>
    Promise.resolve({
      refId: row.refId,
      state: 'ready',
      series: [{ ...point, sampleOrigins: { 1000: 'observed' } }],
      provenance: { datasource: 'greptime-sql', queryMode: 'interpolation' }
    })
  );
  expect(second.formulas[0]?.series[0]).toMatchObject({ points: [[1000, 0]], sampleOrigins: { 1000: 'observed' } });
});

it('disables physical differences over a filled group and still evaluates its grouped arithmetic', async () => {
  const plan = {
    version: 1 as const,
    queries: [{ refId: 'a', metric: 'size' }],
    formulas: [
      { id: 'f1', expression: 'diff(a.fill(last))' },
      { id: 'f2', expression: '2 * a.fill(last)' }
    ]
  };
  const observationRequests: string[] = [];
  const result = await executeMetricComposition(plan, (row, observations) => {
    if (observations) observationRequests.push(row.refId);
    return Promise.resolve({
      refId: row.refId,
      state: 'ready',
      provenance: {
        datasource: 'greptime-sql',
        queryMode: observations ? 'observations' : row.interpolation ? 'interpolation' : 'rollup'
      },
      series: [
        {
          key: 'stream',
          name: 'size',
          labels: {},
          points: [
            [1000, 4],
            [2000, 6]
          ],
          sampleOrigins: { 1000: 'observed', 2000: 'last' }
        }
      ]
    });
  });
  expect(observationRequests).toEqual([]);
  expect(result.formulas[0]).toMatchObject({ state: 'unavailable', reason: 'samples' });
  expect(result.formulas[1]?.series[0]?.points).toEqual([
    [1000, 8],
    [2000, 12]
  ]);
});
it('accepts only supported and valid underlying read controls on the dashboard wire', () => {
  const prefix = 'rollup_interpolation_v1:default_zero:auto:300:';
  const wire = (temporal: string) => metricRollupControlSchema.safeParse(prefix + temporal).success;
  expect(wire('raw')).toBe(true);
  expect(wire('rollup_v2:{"mode":"fixed","intervalSeconds":10,"aggregation":"sum"}')).toBe(true);
  for (const control of [
    'rollup_v2:truncated',
    'rollup_v2:{}',
    'rollup_v2:{"mode":"fixed","intervalSeconds":0,"aggregation":"sum"}',
    'rollup_v2:{"mode":"moving","intervalSeconds":10,"aggregation":"sum"}',
    'rollup_v2:{"mode":"fixed","intervalSeconds":10,"aggregation":"sum","layers":[{"kind":"time","intervalSeconds":30,"aggregation":"sum"}]}'
  ])
    expect(wire(control)).toBe(false);
});

it('clips, shifts and merges interpolation origins at calendar window boundaries', () => {
  const source = {
    refId: 'history',
    state: 'ready' as const,
    provenance: { datasource: 'greptime-sql', queryMode: 'interpolation' },
    series: [
      {
        key: 'x',
        name: 'size',
        labels: {},
        points: [
          [1000, 0],
          [2000, 0],
          [3000, 6]
        ],
        sampleOrigins: { 1000: 'observed', 2000: 'default_zero', 3000: 'linear' } as const
      }
    ]
  };
  const parts = [
    { range: { from: 1000, to: 1500 }, seconds: 4, source },
    { range: { from: 2000, to: 2000 }, seconds: 5, source }
  ];
  expect(projectCalendarSegments('f', parts, [], false).series[0]).toMatchObject({
    points: [
      [5000, 0],
      [7000, 0]
    ],
    sampleOrigins: { 5000: 'observed', 7000: 'default_zero' }
  });
  // Equal numeric zeros at the same projected time can have conflicting provenance.
  expect(projectCalendarSegments('f', [parts[0]!, { ...parts[1]!, seconds: 3 }], [], false).state).toBe(
    'contract_error'
  );
});

it('rejects a claimed interpolation population with empty groups or missing sample origins', async () => {
  const plan = {
    version: 1 as const,
    queries: [{ refId: 'a', metric: 'size' }],
    formulas: [{ id: 'f1', expression: 'default_zero(a)' }]
  };
  const common = { name: 'size', labels: {}, key: 'x' };
  for (const group of [
    { ...common, points: [], sampleOrigins: {} },
    {
      ...common,
      points: [
        [1000, 0],
        [2000, 4]
      ],
      sampleOrigins: { 1000: 'observed' as const }
    }
  ]) {
    const result = await executeMetricComposition(plan, row =>
      Promise.resolve({
        refId: row.refId,
        state: 'ready',
        provenance: { datasource: 'greptime-sql', queryMode: 'interpolation' },
        series: [group]
      })
    );
    expect(result.formulas[0]?.state).toBe('unavailable');
  }
});
