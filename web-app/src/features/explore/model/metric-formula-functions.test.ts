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
import { encodeMetricPlan, parseMetricPlan, validateMetricPlan, type MetricPlan } from '@/platform/perses';
import { metricFormulaOptions } from './metric-formula-functions';

it.each(metricFormulaOptions('a'))(
  'offers a valid, round-trippable $name formula for a single source',
  ({ expression, disabled }) => {
    const plan: MetricPlan = {
      version: 1,
      queries: [{ refId: 'a', metric: 'cpu' }],
      formulas: [{ id: 'f1', expression, alias: 'CPU' }]
    };
    expect(disabled).toBe(false);
    expect(validateMetricPlan(plan)).toEqual([]);
    expect(parseMetricPlan(encodeMetricPlan(plan))).toEqual(plan);
  }
);
it('disables options that would exceed the formula limit', () => {
  const full = 'a' + ' + 1'.repeat(63);
  expect(metricFormulaOptions(full).every(option => option.disabled)).toBe(true);
});

it.each([
  ['round', 'round(a / 2, 0)'],
  ['ceil', 'ceil(a / 2)'],
  ['floor', 'floor(a / 2)'],
  ['clamp_min', 'clamp_min(a / 2, 0)'],
  ['clamp_max', 'clamp_max(a / 2, 0)'],
  ['cutoff_min', 'cutoff_min(a / 2, 0)'],
  ['cutoff_max', 'cutoff_max(a / 2, 0)']
])('wraps compound operands with editable defaults for %s', (name, expression) => {
  expect(metricFormulaOptions('a / 2').find(option => option.name === name)).toEqual({
    name,
    expression,
    disabled: false
  });
});

it('disables source-only fills on arithmetic expressions', () => {
  const options = metricFormulaOptions('a + 3');
  for (const name of ['fill', 'default_zero']) {
    expect(options.find(option => option.name === name)?.disabled).toBe(true);
  }
});
