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

const query = { refId: 'a', metric: 'measured_events', groupBy: 'host', step: '20' };
const plan: MetricPlan = {
  version: 1,
  queries: [query],
  formulas: [
    { id: 'f1', expression: 'a.as_count()' },
    { id: 'f2', expression: '2 * as_count(a)' },
    { id: 'f3', expression: 'as_rate(a)' }
  ]
};

it('shares each typed source read across equivalent formulas without replacing the displayed source', async () => {
  const controls: Array<string | undefined> = [];
  const result = await executeMetricComposition(plan, row => {
    const control = metricTemporalControl(row);
    controls.push(control);
    const count = control === 'rollup_type_v1:as_count:raw';
    return Promise.resolve({
      refId: row.refId,
      state: 'ready',
      provenance: {
        datasource: 'greptime-sql',
        queryMode: control ? 'type-modifier' : 'rollup',
        query: control ?? null
      },
      series: [{ key: 'host-a', name: query.metric, labels: { host: 'alpha' }, points: [[20000, count ? 6 : 0.3]] }]
    });
  });
  expect(controls).toEqual([undefined, 'rollup_type_v1:as_count:raw', 'rollup_type_v1:as_rate:raw']);
  expect(result.sources).toHaveLength(1);
  expect(result.formulas.map(formula => formula.series[0]?.points)).toEqual([
    [[20000, 6]],
    [[20000, 12]],
    [[20000, 0.3]]
  ]);
});

it('rejects ordinary lookback values passed off as converted values', async () => {
  const result = await executeMetricComposition(plan, row =>
    Promise.resolve({
      refId: row.refId,
      state: 'ready',
      provenance: { datasource: 'Greptime-promql', queryMode: 'promql' },
      series: [{ key: 'one', name: query.metric, labels: {}, points: [[20000, 6]] }]
    })
  );
  expect(result.formulas.map(formula => formula.state)).toEqual(['unavailable', 'unavailable', 'unavailable']);
});

it('requires the physical source in both spellings and reserves them for the metrics dialect', () => {
  for (const expression of ['a.as_rate()', 'as_count( a )', 'a.as_count() / b.as_rate()']) {
    expect(parseQueryFormula(expression, 'metrics').references).toContain('a');
    expect(() => parseQueryFormula(expression)).toThrow();
  }
  for (const expression of ['as_count(a + b)', 'as_rate(3)', 'a.as_rate(1)', 'as_count(as_count(a))'])
    expect(() => parseQueryFormula(expression, 'metrics')).toThrow();
});

it('can request the original gauge display for moving and layered rollups without nesting source modifiers', () => {
  const controls = [
    { mode: 'moving', aggregation: 'avg', intervalSeconds: 20 },
    {
      mode: 'fixed',
      aggregation: 'sum',
      intervalSeconds: 10,
      layers: [{ kind: 'time', aggregation: 'max', intervalSeconds: 20 }]
    }
  ];
  for (const inner of controls) {
    const control = 'rollup_v2:' + JSON.stringify(inner);
    expect(metricRollupControlSchema.safeParse(control).success).toBe(true);
    for (const modifier of ['as_count', 'as_rate'])
      expect(metricRollupControlSchema.safeParse('rollup_type_v1:' + modifier + ':' + control).success).toBe(true);
  }
  expect(metricRollupControlSchema.safeParse('rollup_type_v1:as_rate:rollup_type_v1:as_count:raw').success).toBe(false);
});
