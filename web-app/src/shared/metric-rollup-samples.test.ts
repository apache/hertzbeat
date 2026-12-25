/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { scalarMetricSamples } from './metric-scalar-samples';

describe('native scalar bucket gaps', () => {
  const observed = [
    [60000, 0],
    [180000, 8]
  ];
  it('inserts a missing bucket only from returned Greptime rollup metadata', () => {
    expect(scalarMetricSamples(observed, 'greptime-sql', 'number', 1, '120000')).toEqual({
      allowsGaps: true,
      points: [
        [60000, 0],
        [120000, null],
        [180000, 8]
      ]
    });
    expect(scalarMetricSamples(observed, 'Greptime-promql', 'number', 1, '120000')).toEqual({ points: observed });
  });
  it('rejects an out-of-range marker or a missing source observation', () => {
    for (const gap of ['60000', '240000', 'NaN'])
      expect(scalarMetricSamples(observed, 'greptime-sql', 'number', 1, gap)).toBeUndefined();
    expect(
      scalarMetricSamples(
        [
          [60000, null],
          [180000, 8]
        ],
        'greptime-sql',
        'number',
        1,
        '120000'
      )
    ).toBeUndefined();
  });
});
