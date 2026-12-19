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
import {
  encodeMetricPlan,
  metricRollupControlSchema,
  metricTemporalControl,
  parseMetricPlan,
  updateMetricQueryRow,
  type MetricPlan
} from './metric-plan';

const blank: MetricPlan = { version: 1, queries: [{ refId: 'a', metric: '' }], formulas: [] };
const source = { metric: 'capacity', aggregation: 'sum', groupBy: 'team', step: '12' };
const authored = updateMetricQueryRow(blank, 'a', source);

it('requests automatic weighting on a newly authored sum, without migrating an old explicit source', () => {
  const [row] = parseMetricPlan(encodeMetricPlan(authored)).queries;
  expect(metricTemporalControl(row!)).toBe('rollup_auto_weighted_v1:raw');
  expect(metricTemporalControl({ refId: 'a', ...source })).toBeUndefined();
});

it('retains a manual cancellation across query edits, a save and a reopen', () => {
  const off = updateMetricQueryRow(authored, 'a', { autoWeight: false });
  const edited = updateMetricQueryRow(off, 'a', { groupBy: 'host' });
  const [row] = parseMetricPlan(encodeMetricPlan(edited)).queries;
  expect(row!.autoWeight).toBe(false);
  expect(metricTemporalControl(row!)).toBeUndefined();
});

it('preserves explicit transforms and only requests eligible fixed spatial sums', () => {
  const row = authored.queries[0]!;
  expect([row, row].map(metricTemporalControl)).toEqual(Array(2).fill('rollup_auto_weighted_v1:raw'));
  expect(metricTemporalControl({ ...row, aggregation: 'avg' })).toBeUndefined();
  expect(metricTemporalControl({ ...row, temporalAggregation: 'rate' })).toBe('rate');
  expect(metricTemporalControl({ ...row, typeModifier: 'weighted' })).toBe('rollup_weighted_v1:raw');
  expect(metricTemporalControl({ ...row, typeModifier: 'as_rate' })).toContain('type_v1:as_rate:');
  expect(metricTemporalControl({ ...row, rollup: { aggregation: 'avg', intervalSeconds: 12 } })).toBe(
    'rollup_auto_weighted_v1:rollup_avg_12'
  );
  expect(metricTemporalControl({ ...row, rollup: { aggregation: 'min', intervalSeconds: 12 } })).toBe('rollup_min_12');
  expect(metricRollupControlSchema.safeParse('rollup_auto_weighted_v1:rollup_min_12').success).toBe(false);
  expect(metricRollupControlSchema.safeParse('rollup_auto_weighted_v1:rollup_avg_12').success).toBe(true);
});
