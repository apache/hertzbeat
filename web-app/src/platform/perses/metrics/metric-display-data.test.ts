/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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
import { metricDisplayData, metricLegendNames } from './metric-display-data';
import type { MetricQueryRow } from './metric-plan';
import type { MetricSeries } from './metric-series';

const row: MetricQueryRow = {
  refId: 'a',
  metric: 'water_level',
  groupBy: 'station',
  referenceJoin: { type: 'inner', table: 'stations', field: 'station', column: 'id', columns: ['station_name'] }
};
const series = {
  key: 'a:9414290',
  name: 'water_level',
  labels: { station: '9414290', station_name: 'San Francisco', source: 'NOAA' },
  points: [[1000, 0.564]]
};

it('keeps a selected reference column visible for a single joined group', () => {
  const label = 'station="9414290", station_name="San Francisco"';
  expect(metricLegendNames([series], 'station', [row])).toEqual([label]);
  expect(metricDisplayData([series], { from: 1000, to: 2000 }, 'station', [row]).series[0]?.displayName).toBe(label);
  expect(metricLegendNames([series], 'station')).toEqual(['9414290']);
});

it('keeps a common projected value and omits absent columns from unmatched groups', () => {
  const second = { ...series, key: 'b', labels: { station: '002', station_name: 'San Francisco' } };
  const unmatched: MetricSeries = { ...series, key: 'c', labels: { station: '003' } };
  expect(metricLegendNames([series, second], 'station', [row])[1]).toContain('San Francisco');
  expect(metricLegendNames([series, second, unmatched], 'station', [row])[2]).toBe('station="003"');
});
