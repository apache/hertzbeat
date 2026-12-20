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

const response = (source: MetricSourceResult) => Promise.resolve(source);
const plan = {
  version: 1 as const,
  queries: [{ refId: 'a', metric: 'level', groupBy: 'rack' }],
  formulas: [
    { id: 'f1', expression: "top(a, 5, 'max', 'desc')" },
    { id: 'f2', expression: 'abs(a)' }
  ]
};
const series = Array.from({ length: 134 }, (_, index) => ({
  key: String(index),
  name: 'level',
  labels: { rack: String(index) },
  unit: 'By',
  points: [
    [1000, index],
    [3000, 0]
  ]
}));
it('keeps the ordinary prefix local to its source and uses the separately ranked full population', async () => {
  const data = await executeMetricComposition(plan, (row, _observed, rank) =>
    response({
      refId: row.refId,
      state: 'ready',
      series: rank ? series.slice(-5).reverse() : series.slice(0, 32),
      provenance: { datasource: 'Greptime-promql', queryMode: rank ? 'rank' : 'promql' }
    })
  );
  expect(data.sources[0]?.series).toHaveLength(32);
  expect(data.formulas[0]?.series.map(s => s.labels.rack)).toEqual(['133', '132', '131', '130', '129']);
  expect(data.formulas[0]?.series[0]).toMatchObject({
    unit: 'By',
    points: [
      [1000, 133],
      [3000, 0]
    ]
  });
  expect(data.formulas[1]?.series).toHaveLength(32);
});
it('rejects a provider returning an ordinary successful prefix for a rank request', async () => {
  const load = (): Promise<MetricSourceResult> =>
    response({
      refId: 'a',
      state: 'ready',
      series: series.slice(0, 32),
      provenance: { datasource: 'Greptime-promql', queryMode: 'promql' }
    });
  expect((await executeMetricComposition(plan, load)).formulas[0]).toMatchObject({
    state: 'unavailable',
    reason: 'population',
    series: []
  });
});
it('uses the separate documented limits for general and convenience forms', () => {
  for (const n of [5, 10, 25, 50, 100])
    for (const stat of ['max', 'mean', 'min', 'sum', 'last', 'l2norm', 'area'])
      for (const dir of ['asc', 'desc'])
        expect(parseQueryFormula(`top(a,${n},'${stat}','${dir}')`, 'metrics').references).toEqual(['a']);
  for (const expr of ['bottom10_min(a)', 'top15_area(a)', 'top20_l2norm(a)']) {
    expect(parseQueryFormula(expr, 'metrics').references).toEqual(['a']);
    expect(() => parseQueryFormula(expr)).toThrow();
  }
  for (const expr of ["top(a,15,'min','asc')", 'bottom100_min(a)', 'top5_sum(a)', "top(a,5,'max','up')"])
    expect(() => parseQueryFormula(expr, 'metrics')).toThrow();
});

it('shares equivalent selections and distinguishes an authenticated empty window from unsupported providers', async () => {
  const requests: string[] = [];
  const aliases = {
    ...plan,
    formulas: [
      { id: 'f1', expression: "top(a, 10, 'min', 'asc')" },
      { id: 'f2', expression: 'bottom10_min(a)' }
    ]
  };
  const data = await executeMetricComposition(aliases, (row, _observed, rank) => {
    if (rank) requests.push(JSON.stringify(rank));
    return response({
      refId: row.refId,
      state: 'empty',
      series: [],
      provenance: { datasource: 'greptime-sql', queryMode: rank ? 'rank' : 'rollup' }
    });
  });
  expect(requests).toHaveLength(1);
  expect(data.formulas.map(f => f.state)).toEqual(['empty', 'empty']);
  const other = await executeMetricComposition(aliases, row =>
    response({
      refId: row.refId,
      state: 'empty',
      series: [],
      provenance: { datasource: 'partial-provider', queryMode: 'rank' }
    })
  );
  expect(other.formulas.map(f => f.reason)).toEqual(['population', 'population']);
});
it('cancels before issuing another window selection', async () => {
  const controller = new AbortController();
  const ranks: string[] = [];
  const work = executeMetricComposition(
    {
      ...plan,
      formulas: [
        { id: 'f1', expression: 'top5_max(a)' },
        { id: 'f2', expression: 'top5_min(a)' }
      ]
    },
    (row, _obs, rank) => {
      if (rank && 'by' in rank) {
        ranks.push(rank.by);
        controller.abort();
      }
      return response({ refId: row.refId, state: 'empty', series: [] });
    },
    controller.signal
  );
  await expect(work).rejects.toMatchObject({ name: 'AbortError' });
  expect(ranks).toEqual(['max']);
});

it('normalizes every shorthand to one count, statistic and direction', () => {
  for (const [prefix, direction] of [
    ['top', 'desc'],
    ['bottom', 'asc']
  ] as const) {
    for (const limit of [5, 10, 15, 20])
      for (const by of ['mean', 'min', 'max', 'last', 'area', 'l2norm']) {
        for (const suffix of ['', '2']) {
          const spelling = prefix + limit + '_' + by + suffix + '(b)';
          expect(parseQueryFormula(spelling, 'metrics')).toMatchObject({
            references: ['b'],
            ast: { kind: 'rank', rank: { limit, by, direction } }
          });
        }
      }
  }
});
