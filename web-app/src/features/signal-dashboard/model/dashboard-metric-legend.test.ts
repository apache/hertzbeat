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
import { dashboardMetricLegend } from './dashboard-metric-legend';

const series = ['warning', 'critical'].map(target => ({
  name: 'http.server.duration',
  key: target + '-key',
  labels: { instance: 'shared', target },
  points: [{ timestamp: 1, value: 1 }]
}));
const query = { name: 'http.server.duration', groupBy: 'target' };
it('keeps exact sample identities and shortens only an unambiguous dashboard legend', () => {
  for (const metric of [query, { name: query.name }]) {
    const result = dashboardMetricLegend(series, metric);
    expect(result.map(row => row.displayName)).toEqual(['warning', 'critical']);
    expect(result[1]).toMatchObject({ key: 'critical-key', labels: { instance: 'shared', target: 'critical' } });
    expect(result[0]!.points).toBe(series[0]!.points);
  }
  expect(series[0]).not.toHaveProperty('displayName');
  const single = series.slice(0, 1);
  expect(dashboardMetricLegend(single, query)[0]?.displayName).toBe('warning');
  expect(dashboardMetricLegend(single, { name: query.name })).toBe(single);
});
it('preserves aliases and complete descriptions for colliding, mixed and partial dimensions', () => {
  const alias = [series[0]!, { ...series[1]!, displayName: 'Site B' }];
  const mixed = [series[0]!, { ...series[1]!, name: 'other' }];
  const absent = [series[0]!, { ...series[1]!, labels: { instance: 'shared' } }];
  const same = series.map(line => ({ ...line, labels: { target: 'same' } }));
  for (const input of [alias, mixed, absent, same]) expect(dashboardMetricLegend(input, query)).toBe(input);
});
