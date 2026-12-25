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
import { describe, expect, it } from 'vitest';
import { captureIncidentMetricQuery, parseIncidentMetricQuery } from './incident-metric-query';

describe('incident metric query', () => {
  it('pins the applied metric and presentation without carrying navigation history', () => {
    const metricView = JSON.stringify({ mode: 'number', hidden: [], numberCalculation: 'max' });
    const graph = captureIncidentMetricQuery(
      {
        signal: 'metrics',
        query: 'requests',
        timeRange: 'last-1h',
        metricView,
        groupBy: 'team',
        savedView: 'old',
        timeZone: 'America/New_York'
      },
      { from: 1000, to: 2000 }
    );
    expect(graph).toEqual({
      signal: 'metrics',
      query: 'requests',
      timeRange: 'last-1h',
      groupBy: 'team',
      metricView,
      start: 1000,
      end: 2000,
      timeZone: 'America/New_York'
    });
    expect(parseIncidentMetricQuery({ ...graph, returnTo: '/monitors' })).toBeUndefined();
    expect(parseIncidentMetricQuery({ ...graph, metricView: '{}' })).toBeUndefined();
    expect(parseIncidentMetricQuery({ ...graph, end: 900 })).toBeUndefined();
  });
  it('requires a metric query and exact range', () => {
    expect(
      captureIncidentMetricQuery({ signal: 'metrics', timeRange: 'last-1h' }, { from: 1000, to: 2000 })
    ).toBeUndefined();
    expect(
      captureIncidentMetricQuery({ signal: 'metrics', timeRange: 'last-1h', query: 'm' }, undefined)
    ).toBeUndefined();
  });
});
