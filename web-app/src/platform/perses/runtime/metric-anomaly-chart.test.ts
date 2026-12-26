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
import { withAnomalyBands } from './metric-anomaly-chart';

const edge = (side: 'lower' | 'upper', values: Array<[number, number | null]>, queryIndex = 0, pair = 'F1:api') => ({
  queryIndex,
  sourceSeries: { name: 'alias', values, anomalyBand: { edge: side, pair } },
  values
});
const upper = edge('upper', [
  [1, 2],
  [2, 4],
  [3, 5],
  [4, 4],
  [5, 7]
]);
const lower = edge('lower', [
  [1, -4],
  [2, -1],
  [3, null],
  [4, 0],
  [5, -2]
]);
const selected = { type: 'bar', datasetIndex: 0, yAxisIndex: 1, stack: 'all', connectNulls: true };
const second = { ...selected, datasetIndex: 1 };
const measured = { type: 'bar', datasetIndex: 2, stack: 'all' };

describe('metric anomaly bands', () => {
  it('draws signed bounds on the selected axis, breaks at missing samples, and leaves measurements untouched', () => {
    const option = { series: [selected, second, measured] };
    const drawn = withAnomalyBands(option, [lower, upper, { values: [[1, 3]] }]);
    expect(drawn.series).toMatchObject([
      { type: 'line', datasetIndex: 0, connectNulls: false },
      { type: 'line', datasetIndex: 1, connectNulls: false },
      measured,
      {
        type: 'custom',
        yAxisIndex: 1,
        silent: true,
        data: [
          [1, -4, 2, 2, -1, 4],
          [4, 0, 4, 5, -2, 7]
        ]
      }
    ]);
    expect(drawn.series).not.toHaveProperty('0.stack');
    expect(selected.stack).toBe('all');
    expect(option.series).toHaveLength(3);
  });

  it('does not cross different formulas, queries, axes or an unselected edge', () => {
    const option = { series: [selected, second] };
    for (const other of [
      edge('upper', upper.values, 1),
      edge('upper', upper.values, 0, 'F2:api'),
      { values: upper.values }
    ])
      expect(withAnomalyBands(option, [lower, other]).series).toHaveLength(2);
    expect(withAnomalyBands({ series: [selected, { ...second, yAxisIndex: 0 }] }, [lower, upper]).series).toHaveLength(
      2
    );
    expect(withAnomalyBands({ series: [selected] }, [lower]).series).toHaveLength(1);
  });

  it('does not bridge a timestamp absent from one edge', () => {
    const sparse = edge('lower', [
      [1, 0],
      [2, 1],
      [4, -1],
      [5, 1]
    ]);
    expect(withAnomalyBands({ series: [selected, second] }, [upper, sparse]).series).toMatchObject([
      {},
      {},
      {
        data: [
          [1, 0, 2, 2, 1, 4],
          [4, -1, 4, 5, 1, 7]
        ]
      }
    ]);
  });

  it('leaves charts without explicit band metadata alone even if the display name looks similar', () => {
    const option = { series: [measured] };
    expect(withAnomalyBands(option, [{ sourceSeries: { name: 'F1.anomalies.upper', values: [] }, values: [] }])).toBe(
      option
    );
  });
});
