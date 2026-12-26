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
import { parseMetricResponse } from '../datasource/hertzbeat-query-schema';
import { executeMetricComposition } from './metric-composition-executor';
import type { MetricSourceResult } from './metric-composition';

const plan = {
  version: 1 as const,
  queries: [{ refId: 'a', metric: 'temperature', groupBy: 'rack' }],
  formulas: [
    { id: 'f1', expression: "outliers(a, 'mad', 3, 50)" },
    { id: 'f2', expression: "outliers(a, 'MAD', 3.0, 50)" }
  ]
};
it('parses the two families, scaled variants and only their documented parameters', () => {
  for (const expression of [
    plan.formulas[0]!.expression,
    'outliers(b,"scaledMAD",0.33,0)',
    "outliers(a, 'DBSCAN', 1)",
    "outliers(a, 'scaledDBSCAN', 7)"
  ])
    expect(parseQueryFormula(expression, 'metrics').references).toEqual([expression.match(/\(([ab])/)![1]]);
  for (const expr of [
    "outliers(a,'MAD',3)",
    "outliers(a,'MAD',3,101)",
    "outliers(a,'DBSCAN',0)",
    "outliers(a,'DBSCAN',1,50)",
    "outliers(a,'other',1)"
  ])
    expect(() => parseQueryFormula(expr, 'metrics')).toThrow();
  expect(() => parseQueryFormula(plan.formulas[0]!.expression)).toThrow();
});
it('uses a complete selection once for equal requests and preserves the observed series', async () => {
  const request: unknown[] = [];
  const source = {
    key: 'r39',
    name: 'temperature',
    labels: { rack: 'r39' },
    unit: 'K',
    points: [
      [1000, 310],
      [2000, 320]
    ]
  };
  const result = await executeMetricComposition(plan, (row, _observations, selection) => {
    if (selection) request.push(selection);
    return Promise.resolve({
      refId: row.refId,
      state: 'ready',
      series: [selection ? source : { ...source, labels: { rack: 'r00' } }],
      provenance: { datasource: 'Greptime-promql', queryMode: selection ? 'outliers' : 'promql' }
    } satisfies MetricSourceResult);
  });
  expect(request).toHaveLength(1);
  expect(result.sources[0]?.series[0]?.labels.rack).toBe('r00');
  for (const formula of result.formulas)
    expect(formula.series[0]).toMatchObject({ labels: source.labels, unit: 'K', points: source.points });
});
it('distinguishes no outliers from an ordinary successful prefix or a missing population', async () => {
  for (const [mode, state] of [
    ['outliers', 'empty'],
    ['rank', 'unavailable'],
    ['promql', 'unavailable']
  ]) {
    const result = await executeMetricComposition(plan, row =>
      Promise.resolve({
        refId: row.refId,
        state: 'empty',
        series: [],
        provenance: { datasource: 'greptime-sql', queryMode: mode! }
      })
    );
    expect(result.formulas.map(f => f.state)).toEqual([state, state]);
  }
});

it('retains all selected peers beyond the former saved-panel rank limit', () => {
  const timeWindow = { from: 1000, to: 2000 };
  const frames = Array.from({ length: 105 }, (_, i) => ({
    schema: {
      labels: { host: String(i) },
      meta: null,
      fields: [
        { name: 'timestamp', type: 'time', unit: null },
        { name: 'length', type: 'number', unit: 'By' }
      ]
    },
    data: [[1000, i]]
  }));
  const console = {
    context: {
      entityId: null,
      entityType: null,
      entityName: null,
      serviceName: null,
      serviceNamespace: null,
      environment: null,
      collectorId: null,
      instance: null,
      endpoint: null,
      operationName: null,
      start: 1000,
      end: 2000
    },
    query: 'query',
    datasource: 'greptime-sql',
    queryMode: 'outliers',
    emptyStateReason: null,
    errorMessage: null,
    results: { refId: 'a', status: 200, msg: null, frames },
    stats: { totalSeries: 105, nonEmptySeries: 105, latestObservedAt: 1000 }
  };
  expect(parseMetricResponse(console, timeWindow, { algorithm: 'dbscan', tolerance: 0.05 })?.series).toHaveLength(105);
  expect(() => parseMetricResponse(console, timeWindow)).toThrow();
});
