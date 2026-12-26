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
import { metricTemporalControl, type MetricSeries } from '@/platform/perses';
import { graphAlertOutputs, graphThresholdExpression } from './metric-graph-alert';
import type { MetricConsole } from './explore-signal-contract';

it('persists a logical name and current scope when handing a derived series to a monitor', () => {
  const query = {
    signal: 'metrics',
    query: 'derived.health',
    timeRange: 'last-30m',
    serviceName: 'orders',
    step: '30'
  } as const;
  const series: MetricSeries[] = [{ key: 's', name: 'derived.health', labels: {}, points: [[1000, 0]] }];
  const window = { from: 1000, to: 61000 };
  const params = { query: query.query, serviceName: 'orders', start: '1000', end: '61000', step: '30' };
  const native = { datasource: 'Greptime-promql', queryMode: 'derived', query: '(sum(a)) + (sum(b))' };
  const data: MetricConsole = {
    ...native,
    context: null,
    stats: null,
    results: null,
    emptyStateReason: null,
    errorMessage: null,
    incidentReads: [{ ...native, params, frames: [] }]
  };
  const view = { mode: 'chart', hidden: [] } as const;
  const [out] = graphAlertOutputs(query, data, series, { ...view, hidden: [] }, window);
  expect(out?.expression).toBeUndefined();
  const spec = JSON.parse(graphThresholdExpression(out!, 'max', 60, '>', 0)!);
  expect(spec.input).toEqual({ query: query.query, serviceName: 'orders', step: '30', temporalAggregation: 'raw' });
  const [foreign] = graphAlertOutputs(
    { ...query, serviceName: 'different' },
    data,
    series,
    { ...view, hidden: [] },
    window
  );
  expect(foreign?.windowRead).toBeUndefined();
  const [unrelated] = graphAlertOutputs(
    { ...query, query: 'derived.other' },
    data,
    series,
    { ...view, hidden: [] },
    window
  );
  expect(unrelated?.windowRead).toBeUndefined();
  const temporalAggregation = metricTemporalControl({ metric: query.query, refId: 'a', autoWeight: true });
  expect(temporalAggregation).toBe('rollup_auto_weighted_v1:raw');
  data.incidentReads = [{ ...native, params: { ...params, temporalAggregation: temporalAggregation! }, frames: [] }];
  const [authored] = graphAlertOutputs(query, data, series, { ...view, hidden: [] }, window);
  expect(authored?.windowRead?.input).toEqual(spec.input);
});
