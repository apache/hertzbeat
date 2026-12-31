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
import type { MetricPlan } from '@/platform/perses';
import { applyMetricAsk } from './metric-ask';

const row = {
  refId: 'b',
  metric: 'level',
  alias: 'capacity',
  step: '60',
  metricFilter: 'shard="1"',
  autoWeight: false
};
const plan: MetricPlan = {
  version: 1,
  queries: [{ refId: 'a', metric: 'other' }, row],
  formulas: [{ id: 'f1', expression: 'a+b' }]
};
const suggestion = { metric: 'level', aggregation: 'max' as const, filters: { lane: 'stable' }, groupBy: ['team'] };

it('adds grounded constraints to one row and preserves other draft fields', () => {
  const next = applyMetricAsk(plan, 'b', suggestion, {});
  expect(next?.queries[0]).toBe(plan.queries[0]);
  expect(next?.formulas).toBe(plan.formulas);
  expect(next?.queries[1]).toMatchObject({
    ...row,
    metricFilter: 'shard = "1" AND lane = "stable"',
    groupBy: 'team',
    aggregation: 'max'
  });
});
it('refuses conflicting locks and raw predicates without rewriting the original', () => {
  expect(
    applyMetricAsk(plan, 'b', { ...suggestion, filters: { service_name: 'cart' } }, { service_name: 'orders' })
  ).toBeUndefined();
  expect(
    applyMetricAsk({ ...plan, queries: [{ ...row, metricFilter: 'shard=~"x.*"' }] }, 'b', suggestion, {})
  ).toBeUndefined();
});
