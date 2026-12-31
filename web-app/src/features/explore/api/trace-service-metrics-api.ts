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

import { z } from 'zod';
import { apiMessageGet } from '@/core/http/api-message';
import { isMetricQueryName } from '../model/explore-field-contract';
import type { MetricExploreQuery } from '../model/explore-query';
import { ExploreSignalContractError } from '../model/explore-signal-contract';
import {
  matchesTraceServiceContext,
  traceServiceMetricResult,
  type TraceServiceScope
} from '../model/trace-service-evidence';
import { loadMetricInventory, loadMetricSignal } from './explore-api';
import { metricContextSchema } from './explore-metric-schema';

const relatedMetricsSchema = z.object({
  context: metricContextSchema,
  source: z.literal('backend-related-metrics'),
  candidates: z.array(z.object({ query: z.string().refine(isMetricQueryName) }))
});

export async function loadTraceServiceMetricCandidates(scope: TraceServiceScope, signal: AbortSignal) {
  const query = new URLSearchParams({
    serviceName: scope.serviceName,
    start: String(scope.start),
    end: String(scope.end)
  });
  if (scope.serviceNamespace !== null) query.set('serviceNamespace', scope.serviceNamespace);
  if (scope.environment !== null) query.set('environment', scope.environment);
  const response = relatedMetricsSchema.safeParse(
    await apiMessageGet(`/api/ingestion/otlp/metrics/related?${query}`, { signal })
  );
  if (!response.success || response.data.context.start !== scope.start || response.data.context.end !== scope.end) {
    throw new ExploreSignalContractError();
  }
  const { context, candidates } = response.data;
  if (candidates.length && matchesTraceServiceContext(scope, context)) {
    return [...new Set(candidates.map(candidate => candidate.query))];
  }
  const inventory = await loadMetricInventory(traceMetricQuery(scope), '', signal);
  if (!matchesTraceServiceContext(scope, inventory.context)) throw new ExploreSignalContractError();
  return inventory.items.map(item => item.metricName).filter(isMetricQueryName);
}

export async function loadTraceServiceMetric(scope: TraceServiceScope, name: string, signal: AbortSignal) {
  const absentDimensionMatchers = [];
  if (scope.serviceNamespace === null) absentDimensionMatchers.push('service_namespace=~"^$"');
  if (scope.environment === null) absentDimensionMatchers.push('deployment_environment_name=~"^$"');
  const response = await loadMetricSignal(
    {
      ...traceMetricQuery(scope),
      query: name,
      metricFilter: absentDimensionMatchers.join(',') || undefined
    },
    signal
  );
  if ('kind' in response) throw new ExploreSignalContractError();
  return traceServiceMetricResult(scope, name, response);
}

function traceMetricQuery(scope: TraceServiceScope): MetricExploreQuery {
  return {
    ...scope,
    signal: 'metrics',
    timeRange: 'last-30m',
    serviceNamespace: scope.serviceNamespace ?? undefined,
    environment: scope.environment ?? undefined
  };
}
