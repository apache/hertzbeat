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
import { executeMetricComposition } from './metric-composition-executor';
import { metricRollupControlSchema, metricTemporalControl, type MetricPlan } from './metric-plan';

const control = 'rollup_weighted_v1:raw';
const plan: MetricPlan = {
  version: 1,
  queries: [{ refId: 'a', metric: 'capacity', aggregation: 'sum', groupBy: 'team', step: '60' }],
  formulas: [
    { id: 'f1', expression: 'weighted(a)' },
    { id: 'f2', expression: 'a.weighted() * 2' }
  ]
};

it('shares the scoped weighted operand and preserves the source and its unit', async () => {
  const reads: Array<string | undefined> = [];
  const result = await executeMetricComposition(plan, row => {
    const temporal = metricTemporalControl(row);
    reads.push(temporal);
    return Promise.resolve({
      refId: row.refId,
      state: 'ready',
      provenance: { datasource: 'greptime-sql', queryMode: temporal ? 'weighted' : 'rollup', query: temporal ?? null },
      series: [
        { key: 'blue', name: 'capacity', labels: { team: 'blue' }, unit: 'By', points: [[60000, temporal ? 12 : 36]] }
      ]
    });
  });
  expect(reads).toEqual([undefined, control]);
  expect(result.sources[0]?.series[0]?.points).toEqual([[60000, 36]]);
  expect(result.formulas.map(f => f.series[0]?.points)).toEqual([[[60000, 12]], [[60000, 24]]]);
  expect(result.formulas[0]?.series[0]?.unit).toBe('By');
});

it('requires a physical metric and a verified weighted SQL response', async () => {
  for (const expression of ['weighted(a + b)', 'a.weighted(10)', 'weighted(2)']) {
    expect(() => parseQueryFormula(expression, 'metrics')).toThrow();
  }
  expect(() => parseQueryFormula('weighted(a)')).toThrow();
  const result = await executeMetricComposition(plan, row =>
    Promise.resolve({
      refId: row.refId,
      state: 'ready',
      provenance: { datasource: 'Greptime-promql', queryMode: 'type-modifier', query: control },
      series: [{ key: 'raw', name: 'capacity', labels: {}, points: [[60000, 36]] }]
    })
  );
  expect(result.formulas.map(f => f.state)).toEqual(['unavailable', 'unavailable']);
});

it('accepts graph resolution and fixed averages for weighted reads', () => {
  const prefix = 'rollup_weighted_v1:';
  for (const inner of ['raw', 'rollup_avg_15', 'rollup_v2:{"mode":"fixed","aggregation":"avg","intervalSeconds":15}']) {
    expect(metricRollupControlSchema.safeParse(prefix + inner).success).toBe(true);
  }
  for (const inner of [
    'rate',
    'rollup_sum_15',
    'rollup_v2:{"mode":"moving","aggregation":"avg","intervalSeconds":15}'
  ]) {
    expect(metricRollupControlSchema.safeParse(prefix + inner).success).toBe(false);
  }
});
