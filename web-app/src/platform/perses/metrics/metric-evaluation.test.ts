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
import { evaluateMetricComposition } from './metric-evaluation';
import type { MetricSourceResult } from './metric-composition';
function evaluate(expression: string, leftUnit = 'ms', rightUnit = 'ms') {
  const sources: MetricSourceResult[] = ['a', 'b'].map((refId, index) => ({
    refId,
    metric: refId,
    state: 'ready',
    series: [
      {
        key: refId,
        name: refId,
        labels: { host: 'one' },
        unit: index ? rightUnit : leftUnit,
        points: [[1000, index ? 100 : 10]]
      }
    ]
  }));
  return evaluateMetricComposition(
    {
      version: 1,
      queries: [
        { refId: 'a', metric: 'a' },
        { refId: 'b', metric: 'b' }
      ],
      formulas: [{ id: 'f1', expression }]
    },
    sources
  )[0];
}
it('clamps a reported NaN only at its own group and timestamp', () => {
  const source = (refId: string, host: string, points: unknown[][]) => ({
    key: refId + host,
    name: refId,
    labels: { host },
    unit: 'ms',
    allowsGaps: true,
    points
  });
  const inputs: MetricSourceResult[] = [
    {
      refId: 'a',
      state: 'ready',
      series: [
        source('a', 'one', [
          [1000, null],
          [2000, 3],
          [4000, null]
        ])
      ]
    },
    {
      refId: 'b',
      state: 'ready',
      series: [
        source('b', 'one', [
          [1000, 2],
          [3000, 4]
        ]),
        source('b', 'two', [[1000, 9]])
      ]
    }
  ];
  const result = evaluateMetricComposition(
    {
      version: 1,
      queries: [
        { refId: 'a', metric: 'x', groupBy: 'host' },
        { refId: 'b', metric: 'y', groupBy: 'host' }
      ],
      formulas: [
        { id: 'f1', expression: 'clamp_min(a+b, 5)' },
        { id: 'f2', expression: 'cutoff_max(a, 3)' }
      ]
    },
    inputs
  );
  expect(result[0]?.series.map(s => [s.labels.host, s.points])).toEqual([
    [
      'one',
      [
        [1000, 5],
        [2000, null],
        [3000, null],
        [4000, null]
      ]
    ],
    ['two', [[1000, null]]]
  ]);
  expect(result[1]?.series[0]?.points).toEqual([
    [1000, null],
    [2000, 3],
    [4000, null]
  ]);
});
it.each([
  ['abs(a)', 'ms'],
  ['round(a, -1)', 'ms'],
  ['ceil(a)', 'ms'],
  ['floor(a)', 'ms'],
  ['clamp_min(a, -10)', 'ms'],
  ['cutoff_max(clamp_max(a, 12), 10)', 'ms'],
  ['minimum(a, 96)', 'ms'],
  ['maximum(-2, a)', 'ms'],
  ['minimum(80 + 16, a)', 'ms'],
  ['maximum(a, log2(b))', undefined],
  ['minimum(a, cumsum(32))', undefined],
  ['minimum(cumsum(32), a)', undefined],
  ['log2(a)', undefined],
  ['log10(a)', undefined],
  ['pow(a,1)', 'ms'],
  ['pow(a,2)', undefined],
  ['pow(a,b)', undefined],
  ['pow(a,1+0)', undefined]
] as const)('uses conservative unit policy for %s', (expression, unit) => {
  const result = evaluate(expression);
  expect(result?.state).toBe('ready');
  expect(result?.series[0]?.unit).toBe(unit);
});
it.each([
  'abs(minimum(a,b))',
  'log10(maximum(a,b))',
  'pow(a+b,0)',
  'pow(a,minimum(a,b))',
  'log2(abs(a-b))',
  'round(cutoff_min(a+b,0))'
])('does not mask incompatible child units inside %s', expression => {
  expect(evaluate(expression, 'ms', 'bytes')).toMatchObject({ state: 'unavailable', reason: 'unit', series: [] });
});
