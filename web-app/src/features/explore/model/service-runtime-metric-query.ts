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

import { buildServicesPath, type ServicesQuery } from '@/shared/navigation/services-path';
import type { MetricExploreQuery } from './explore-query';
import type { MetricInventory } from './explore-metric-inventory';

type RuntimeMetric = MetricInventory['items'][number];
export type RuntimeMetricScope = MetricExploreQuery & { start: number; end: number };
const jvmDimensions: ReadonlyArray<readonly [string, string]> = [
  ['jvm_memory_', 'jvm_memory_type,jvm_memory_pool_name'],
  ['jvm_thread_', 'jvm_thread_state,jvm_thread_daemon'],
  ['jvm_gc_', 'jvm_gc_name,jvm_gc_action']
];

export function runtimeMetricChoices(items: RuntimeMetric[]) {
  // A declared histogram is queried as one distribution, without duplicate sum and count choices.
  const histograms = new Set(items.filter(isRuntimeHistogram).map(item => item.metricName));
  return items.filter(
    item => !histograms.has(item.metricName.replace(/_(count|sum)$/u, '_bucket')) || isRuntimeHistogram(item)
  );
}

export function isRuntimeHistogram(item: RuntimeMetric) {
  return item.metadata?.declaredType === 'histogram' && item.metricName.endsWith('_bucket');
}

export function buildRuntimeSeriesQuery(scope: RuntimeMetricScope, source: ServicesQuery, metric: RuntimeMetric) {
  const histogram = isRuntimeHistogram(metric);
  const jvm = jvmDimensions.find(([prefix]) => metric.metricName.startsWith(prefix))?.[1];
  const scalarAggregation = metric.metadata?.declaredType === 'gauge' ? 'avg' : 'sum';
  return {
    ...scope,
    query: metric.metricName,
    groupBy: jvm ? 'service_instance_id,' + jvm : 'service_instance_id',
    aggregation: histogram ? 'histogram_p95' : scalarAggregation,
    temporalAggregation: histogram && metric.metadata?.temporality === 'cumulative' ? 'rate' : 'raw',
    step: String(Math.max(1, Math.ceil((scope.end - scope.start) / 240_000))),
    servicesReturnTo: buildServicesPath({
      ...source,
      runtimeMetric: metric.metricName,
      timeZone: scope.timeZone ?? 'UTC'
    })
  } satisfies RuntimeMetricScope;
}
