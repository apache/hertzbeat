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
import type { MetricInventory } from './explore-metric-inventory';
import { buildRuntimeSeriesQuery, runtimeMetricChoices } from './service-runtime-metric-query';

const scope = {
  signal: 'metrics',
  timeRange: 'last-30m',
  start: 1_750_000_000_000,
  end: 1_750_003_600_000,
  serviceName: 'checkout'
} as const;
function item(metricName: string, declaredType: string, temporality = 'instant'): MetricInventory['items'][number] {
  return {
    metricName,
    family: 'runtime',
    metadata: {
      state: 'available',
      source: 'otlp',
      quality: 'exact',
      originalName: metricName,
      declaredType,
      declaredUnit: null,
      temporality,
      description: null,
      sampleRole: 'unknown',
      sampleUnit: null
    }
  };
}
it('groups JVM gauges by pool and instance with a bounded sample budget', () => {
  const query = buildRuntimeSeriesQuery(
    scope,
    { observed: true, serviceName: 'checkout' },
    item('jvm_memory_used_bytes', 'gauge')
  );
  expect(query).toMatchObject({
    aggregation: 'avg',
    temporalAggregation: 'raw',
    groupBy: 'service_instance_id,jvm_memory_type,jvm_memory_pool_name',
    step: '15'
  });
});
it('offers a single histogram and derives p95 from cumulative buckets without hiding other counters', () => {
  const histogram = item('jvm_gc_duration_seconds_bucket', 'histogram', 'cumulative');
  const counter = item('requests_count', 'sum', 'cumulative');
  expect(
    runtimeMetricChoices([
      histogram,
      item('jvm_gc_duration_seconds_count', 'sum'),
      item('jvm_gc_duration_seconds_sum', 'sum'),
      counter
    ])
  ).toEqual([histogram, counter]);
  expect(buildRuntimeSeriesQuery(scope, {}, histogram)).toMatchObject({
    aggregation: 'histogram_p95',
    temporalAggregation: 'rate'
  });
  expect(buildRuntimeSeriesQuery(scope, {}, item('duration_bucket', 'histogram', 'delta'))).toMatchObject({
    aggregation: 'histogram_p95',
    temporalAggregation: 'raw'
  });
});
