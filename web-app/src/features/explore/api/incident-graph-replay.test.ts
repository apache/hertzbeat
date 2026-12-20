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
import { captureMetricRead, replayIncidentGraph, retainedConsole } from './incident-graph-replay';
import { metricResultState } from '../model/explore-signal-model';
import type { IncidentMetricQuery } from '../model/incident-metric-query';

const query: IncidentMetricQuery = {
  signal: 'metrics',
  query: 'orders',
  timeRange: 'last-1h',
  start: 1000,
  end: 2000,
  timeZone: 'UTC'
};
const read = {
  params: { start: '1000', end: '2000', query: 'orders' },
  datasource: 'greptime-promql',
  queryMode: 'range',
  query: 'orders',
  frames: [
    {
      schema: {
        labels: { team: 'harbor' },
        fields: [
          { name: 't', type: 'time' as const, unit: null },
          { name: 'v', type: 'number' as const, unit: '{item}' }
        ],
        meta: null
      },
      data: [
        [1000, '-1'],
        [2000, '0']
      ]
    }
  ]
};
describe('retained incident measurements', () => {
  it('reopens native points, groups and units without a provider', async () => {
    const state = metricResultState(await replayIncidentGraph(query, [read]));
    expect(state).toMatchObject({ kind: 'ready', series: [{ labels: { team: 'harbor' }, unit: '{item}' }] });
    if (state.kind === 'ready') expect(state.series[0]?.points.map(row => Number(row[1]))).toEqual([-1, 0]);
  });
  it('uses the applied formula and exact source labels when the provider is gone', async () => {
    const metricPlan = JSON.stringify({
      version: 1,
      queries: [{ refId: 'a', metric: 'orders' }],
      formulas: [{ id: 'f1', expression: 'a * 2' }]
    });
    const result = await replayIncidentGraph({ ...query, metricPlan }, [read]);
    const computed = result.composition?.formulas[0]?.series[0];
    expect(computed?.labels).toMatchObject({ team: 'harbor' });
    expect(computed?.points.map(row => Number(row[1]))).toEqual([-2, 0]);
  });
  it('reopens the same rollup when a saved source has a different JSON field order', async () => {
    const plan = {
      version: 1,
      queries: [
        { refId: 'a', metric: 'orders', rollupPlan: { mode: 'fixed', aggregation: 'sum', intervalSeconds: 60 } }
      ],
      formulas: []
    };
    const result = await replayIncidentGraph({ ...query, metricPlan: JSON.stringify(plan) }, [
      {
        ...read,
        params: {
          ...read.params,
          step: '60',
          temporalAggregation: 'rollup_v2:{"intervalSeconds":60,"aggregation":"sum","mode":"fixed"}'
        }
      }
    ]);
    expect(result.composition?.sources[0]?.state).toBe('ready');
  });
  it('retains successful empty history across a calendar overlap and distinguishes provider failure', async () => {
    const start = Date.parse('2026-11-01T05:45:00Z'),
      end = Date.parse('2026-11-01T06:15:00Z');
    const metricPlan = JSON.stringify({
      version: 1,
      queries: [{ refId: 'a', metric: 'orders' }],
      formulas: [{ id: 'f1', expression: 'calendar_shift(a,"-1d","America/New_York")' }]
    });
    const reads = [0, 86400, 90000].map(seconds => {
      const from = start - 1000 * seconds,
        to = end - 1000 * seconds;
      const params = { query: 'orders', start: String(from), end: String(to) };
      return {
        ...read,
        params,
        frames:
          seconds === 90000
            ? []
            : [
                {
                  ...read.frames[0]!,
                  data: [
                    [from, 3],
                    [to, 4]
                  ]
                }
              ]
      };
    });
    const empty = reads[2]!,
      path = '/?' + new URLSearchParams(empty.params).toString();
    expect(captureMetricRead(path, retainedConsole(empty))).toEqual(empty);
    expect(captureMetricRead(path, { ...retainedConsole(empty), errorMessage: 'unavailable' })).toBeUndefined();
    const data = await replayIncidentGraph({ ...query, start, end, metricPlan }, reads);
    const series = data.composition?.formulas[0]?.series[0];
    expect(data.composition?.formulas[0]?.state).toBe('ready');
    expect(series?.points).toContainEqual([start, 3]);
    expect(series?.points.some(([, value]) => value === 0)).toBe(false);
    await expect(replayIncidentGraph({ ...query, start, end, metricPlan }, reads.slice(0, 2))).rejects.toThrow();
  });
  it('rejects another window or an unconsumed native read', async () => {
    await expect(replayIncidentGraph({ ...query, end: 2001 }, [read])).rejects.toThrow();
    await expect(
      replayIncidentGraph(query, [read, { ...read, params: { ...read.params, query: 'other' } }])
    ).rejects.toThrow();
  });
});
