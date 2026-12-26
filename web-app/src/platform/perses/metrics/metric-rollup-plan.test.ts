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

import { describe, expect, it } from 'vitest';
import {
  encodeMetricPlan,
  metricOutputStep,
  metricTemporalControl,
  parseMetricPlan,
  validateMetricPlan
} from './metric-plan';

const roundTrip = (fields: Record<string, unknown>) => {
  const plan = parseMetricPlan(
    JSON.stringify({ version: 1, queries: [{ refId: 'a', metric: 'gauge', ...fields }], formulas: [] })
  );
  expect(parseMetricPlan(encodeMetricPlan(plan))).toEqual(plan);
  return plan;
};

describe('explicit rollup plans', () => {
  it('keeps the legacy trailing window and serializes a calendar without an evaluation step', () => {
    expect(metricTemporalControl(roundTrip({ rollup: { aggregation: 'sum', intervalSeconds: 60 } }).queries[0]!)).toBe(
      'rollup_sum_60'
    );
    const rollupPlan = {
      mode: 'calendar',
      aggregation: 'sum',
      unit: 'week',
      alignment: 'tuesday',
      timeZone: 'America/New_York'
    };
    const plan = roundTrip({ rollupPlan });
    expect(validateMetricPlan(plan)).toEqual([]);
    expect(JSON.parse(metricTemporalControl(plan.queries[0]!)!.slice('rollup_v2:'.length))).toEqual(rollupPlan);
    expect(metricOutputStep(plan.queries[0]!)).toBeUndefined();
  });

  it('keeps moving width independent of the evaluation cadence', () => {
    const rollupPlan = { mode: 'moving', aggregation: 'sum', intervalSeconds: 120 };
    expect(metricOutputStep(roundTrip({ rollupPlan, step: '60' }).queries[0]!)).toBe('60');
    for (const step of ['120', '240']) expect(validateMetricPlan(roundTrip({ rollupPlan, step }))).toEqual([]);
  });

  it('validates successive space and time layers before executing a saved query', () => {
    const rollupPlan = {
      mode: 'fixed',
      aggregation: 'avg',
      intervalSeconds: 60,
      layers: [
        { kind: 'space', aggregation: 'p99.99', groupBy: 'team' },
        { kind: 'time', aggregation: 'stddev', intervalSeconds: 180 }
      ]
    };
    const ninety = { ...rollupPlan, layers: [{ kind: 'time', aggregation: 'avg', intervalSeconds: 90 }] };
    expect(validateMetricPlan(roundTrip({ rollupPlan: ninety }))).toEqual([]);
    expect(validateMetricPlan(roundTrip({ rollupPlan, groupBy: 'host_name,team' }))).toEqual([]);
    expect(metricOutputStep(roundTrip({ rollupPlan, groupBy: 'host_name,team' }).queries[0]!)).toBe(180);
    expect(validateMetricPlan(roundTrip({ rollupPlan, groupBy: 'host_name' }))).toEqual([
      { row: 'a', reason: 'rollup' }
    ]);
  });
});
