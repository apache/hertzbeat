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

import { expect, it } from 'vitest';
import { metricTemporalControl, type MetricQueryRow, type MetricSeries } from '@/platform/perses';
import { graphReducerSelection } from './metric-graph-threshold-expression';
import { appliedDistributionPercentile } from './metric-graph-distribution';
import { graphAlertOutputs, graphThresholdExpression } from './metric-graph-alert';
import type { IncidentRead, MetricConsole } from './explore-signal-contract';

const range = { from: 1000, to: 61000 };
const params = {
  start: '1000',
  end: '61000',
  query: 'parcel_bucket',
  serviceName: 'parcel',
  groupBy: 'team',
  aggregation: 'histogram_p95',
  step: '10'
};
const series: MetricSeries[] = [
  { key: 'a', name: 'amber', unit: 'ms', labels: { team: 'amber' }, points: [[61000, 4]] }
];
const read: IncidentRead = {
  params,
  query: 'histogram_quantile(0.95, scoped)',
  datasource: 'Greptime-promql',
  queryMode: 'promql',
  frames: [
    {
      schema: {
        fields: [
          { name: '__ts__', type: 'time', unit: null },
          { name: '__value__', type: 'number', unit: 'ms' }
        ],
        labels: { team: 'amber' },
        meta: { distributionMetric: 'parcel_bucket', distributionUnit: 'ms', windowPercentiles: 'p95' }
      },
      data: [[61000, '4']]
    }
  ]
};

function output(capture: IncidentRead) {
  const data: MetricConsole = {
    ...read,
    incidentReads: [capture],
    context: null,
    results: null,
    stats: null,
    errorMessage: null,
    emptyStateReason: null
  };
  return graphAlertOutputs(
    { signal: 'metrics', timeRange: 'last-15m', serviceName: 'parcel', query: 'parcel_bucket' },
    data,
    series,
    { mode: 'chart', hidden: [] },
    range
  )[0]!;
}

it('retains the scoped distribution read for a permitted pooled percentile and preserves plotted-value reducers', () => {
  const eligible = output(read);
  expect(graphReducerSelection(eligible).reducer).toBe('p95');
  expect(graphReducerSelection(eligible, 'avg').reducer).toBe('avg');
  expect(graphReducerSelection(eligible, 'p99').reducer).toBe('p95');
  expect(graphReducerSelection(output({ ...read, params: { ...params, aggregation: 'sum' } })).reducer).toBe('avg');
  expect(appliedDistributionPercentile(eligible.distribution)).toBe('p95');
  expect(
    appliedDistributionPercentile(output({ ...read, params: { ...params, aggregation: 'sum' } }).distribution)
  ).toBeUndefined();
  expect(
    appliedDistributionPercentile(output({ ...read, params: { ...params, aggregation: 'histogram_p50' } }).distribution)
  ).toBeUndefined();
  expect(JSON.parse(graphThresholdExpression(eligible, 'p95', 60, '>', 3)!)).toMatchObject({
    input: {
      query: 'parcel_bucket',
      serviceName: 'parcel',
      groupBy: 'team',
      aggregation: 'histogram_p95',
      temporalAggregation: 'distribution_window'
    },
    reducer: 'percentile',
    scale: 1,
    sourceUnit: 'ms',
    windowSeconds: 60
  });
  expect(graphThresholdExpression(eligible, 'avg', 60, '>', 3)).toContain('avg_over_time');
  expect(graphThresholdExpression(eligible, 'p50', 60, '>', 3)).toBeUndefined();
});

it('accepts a minute through 730 hours for a pooled percentile', () => {
  const eligible = output(read);
  for (const seconds of [60, 86400, 172800, 2628000]) {
    expect(JSON.parse(graphThresholdExpression(eligible, 'p95', seconds, '>', 3)!)).toMatchObject({
      windowSeconds: seconds,
      reducer: 'percentile'
    });
  }
  for (const seconds of [59, 60.5, 2628001]) {
    expect(graphThresholdExpression(eligible, 'p95', seconds, '>', 3)).toBeUndefined();
  }
  expect(graphThresholdExpression(eligible, 'avg', 172800, '>', 3)).toBeUndefined();
});

it('requires measured distribution metadata, an unmodified physical read and exact scope', () => {
  for (const capture of [
    { ...read, frames: [] },
    { ...read, params: { ...params, limit: '1' } },
    { ...read, params: { ...params, serviceName: 'other' } },
    { ...read, params: { ...params, temporalAggregation: 'rate' } },
    { ...read, frames: [{ ...read.frames[0]!, schema: { ...read.frames[0]!.schema!, meta: null } }] }
  ]) {
    expect(graphThresholdExpression(output(capture), 'p95', 60, '>', 3)).toBeUndefined();
  }
});

function plannedOutputs(rows: MetricQueryRow[]) {
  const captures = rows.map(row => ({
    ...read,
    params: {
      ...params,
      step: row.step!,
      aggregation: row.aggregation!,
      temporalAggregation: metricTemporalControl(row)!
    }
  }));
  const data: MetricConsole = {
    ...read,
    context: null,
    results: null,
    stats: null,
    errorMessage: null,
    emptyStateReason: null,
    incidentReads: captures,
    composition: {
      plan: { version: 1, queries: rows, formulas: [] },
      formulas: [],
      sources: rows.map(({ refId }) => ({ refId, state: 'ready', series, provenance: read }))
    }
  };
  return graphAlertOutputs(
    { signal: 'metrics', timeRange: 'last-15m', serviceName: 'parcel' },
    data,
    series,
    { mode: 'chart', hidden: [] },
    range
  );
}

it('keeps each plotted percentile bound to its applied step when two rows have the same native query', () => {
  const row = {
    refId: 'a',
    metric: params.query,
    groupBy: 'team',
    aggregation: 'histogram_p95',
    temporalAggregation: 'raw',
    step: '10'
  } as const;
  const outputs = plannedOutputs([row, { ...row, refId: 'b', step: '20' }]);
  expect(outputs.map(out => out.distribution?.read.input.step)).toEqual(['10', '20']);
  expect(outputs.map(out => graphReducerSelection(out).reducer)).toEqual(['p95', 'p95']);
});

it('offers pooling on the measured raw histogram fallback from default automatic sum', () => {
  const [out] = plannedOutputs([
    {
      refId: 'a',
      metric: params.query,
      groupBy: 'team',
      step: '10',
      aggregation: 'sum',
      temporalAggregation: 'raw',
      autoWeight: true
    }
  ]);
  expect(graphReducerSelection(out)).toMatchObject({ reducer: 'avg', choices: expect.arrayContaining(['avg', 'p95']) });
  expect(JSON.parse(graphThresholdExpression(out!, 'p95', 60, '>', 0)!)).toMatchObject({
    input: { aggregation: 'histogram_p95', temporalAggregation: 'distribution_window', query: params.query }
  });
});
