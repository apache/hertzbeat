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
import { getTimeSeriesValues } from '@perses-dev/components';
import type { TimeSeriesData } from '@perses-dev/spec';
import { logBucketChartData } from './log-bucket-grid';

it('places partial and end-inclusive buckets inside the requested window without changing source timestamps', () => {
  const source: TimeSeriesData = {
    timeRange: { start: new Date(1900), end: new Date(4000) },
    series: [
      { name: 'early', values: [[1000, 10]] },
      {
        name: 'late',
        values: [
          [3000, 0],
          [4000, -1]
        ]
      }
    ]
  };
  const chart = logBucketChartData(source, 1000);
  expect(chart.timeRange).toBe(source.timeRange);
  expect(chart.stepMs).toBe(1000);
  expect(chart.series.map(s => s.values)).toEqual([
    [
      [1950, 10],
      [2500, null],
      [3500, null],
      [4000, null]
    ],
    [
      [1950, null],
      [2500, null],
      [3500, 0],
      [4000, -1]
    ]
  ]);
  const scale = { startMs: 1900, endMs: 4000, stepMs: 1000, rangeMs: 2100 };
  expect(getTimeSeriesValues(chart.series[0]!, scale)).toEqual(chart.series[0]!.values);
  expect(source.series[0]?.values).toEqual([[1000, 10]]);
  expect(source.series[1]?.values).toEqual([
    [3000, 0],
    [4000, -1]
  ]);
});

it.each([
  [1900, 4000, 0],
  [1000, 61000, 1000],
  [4000, 1900, 1000],
  [Number.NaN, 4000, 1000]
])('rejects an invalid or oversized log grid before allocating slots (%s, %s, %s)', (start, end, step) => {
  const data = { timeRange: { start: new Date(start), end: new Date(end) }, series: [] };
  expect(() => logBucketChartData(data, step)).toThrow(RangeError);
});
