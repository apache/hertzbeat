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
import { hertzBeatQuerySchema } from './hertzbeat-query-contract';
const query = {
  signal: 'metrics',
  queryKind: 'composition',
  timeWindow: { from: 1000, to: 2000 },
  plan: {
    version: 1,
    queries: [
      { refId: 'a', metric: 'requests_total' },
      { refId: 'b', metric: 'errors_total' }
    ],
    formulas: [{ id: 'f1', expression: 'b / a' }]
  }
};
describe('controlled metric composition document', () => {
  it('accepts a typed bounded plan without reducing it to its first source', () => {
    expect(hertzBeatQuerySchema.parse(query)).toEqual(query);
  });
  it.each([
    { formulas: [{ id: 'f1', expression: 'missing(a)' }] },
    { formulas: [{ id: 'f1', expression: 'a / c' }] },
    {
      queries: [
        { refId: 'a', metric: 'requests_total' },
        { refId: 'a', metric: 'errors_total' }
      ]
    },
    { queries: [{ refId: 'a', metric: 'select * from metrics' }] }
  ])('rejects invalid plans before any request %j', changes => {
    expect(hertzBeatQuerySchema.safeParse({ ...query, plan: { ...query.plan, ...changes } }).success).toBe(false);
  });
});

it('admits multiweek forecast charts only when every source has a bounded bucket resolution', () => {
  const width = 3600;
  const timeWindow = { from: 1_000, to: 1_000 + 503 * width * 1000 };
  const row = {
    refId: 'a',
    metric: 'water_level',
    aggregation: 'avg',
    rollupPlan: { mode: 'fixed', aggregation: 'avg', intervalSeconds: width }
  };
  const formulas = [{ id: 'f1', expression: "forecast(a, 'seasonal', 2, seasonality='daily')" }];
  const withRows = (rows: object[]) =>
    hertzBeatQuerySchema.safeParse({ ...query, timeWindow, plan: { version: 1, queries: rows, formulas } }).success;
  expect(withRows([row])).toBe(true);
  expect(withRows([row, { refId: 'b', metric: 'water_level' }])).toBe(false);
  expect(withRows([{ ...row, rollupPlan: { ...row.rollupPlan, intervalSeconds: 60 } }])).toBe(false);
  const metric = {
    name: row.metric,
    temporalAggregation: 'rollup_v2:' + JSON.stringify(row.rollupPlan)
  };
  expect(
    hertzBeatQuerySchema.safeParse({ signal: 'metrics', queryKind: 'time-series', metric, timeWindow }).success
  ).toBe(true);
});
