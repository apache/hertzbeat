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

import { z } from 'zod';
import { updateMetricQueryRow, type MetricPlan } from '@/platform/perses';
import { addMetricMatcher, readMetricMatchers } from './metric-label-matchers';

const label = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/u);
const proposedRow = z
  .object({
    metric: z.string().regex(/^[A-Za-z_:][A-Za-z0-9_:]*$/u),
    aggregation: z.enum(['avg', 'sum', 'min', 'max', 'count']).nullable(),
    groupBy: z.array(label).max(4),
    filters: z.record(label, z.string())
  })
  .strict();
export const metricAskResponse = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready'), row: proposedRow }),
  z.object({
    state: z.enum([
      'disabled',
      'ambiguous',
      'empty',
      'unsupported',
      'narrow_scope',
      'inventory_unavailable',
      'model_unavailable'
    ])
  })
]);
export type MetricAskResult = z.infer<typeof metricAskResponse>;
export type MetricAskLocks = Record<string, string | undefined>;
export type MetricAskScope = {
  start: number;
  end: number;
  entityId?: string | undefined;
  serviceName?: string | undefined;
  serviceNamespace?: string | undefined;
  environment?: string | undefined;
  collectorId?: string | undefined;
  instance?: string | undefined;
  endpoint?: string | undefined;
  operationName?: string | undefined;
};

export function metricAskLocks(scope: MetricAskScope): MetricAskLocks {
  return {
    service_name: scope.serviceName,
    service_namespace: scope.serviceNamespace,
    deployment_environment_name: scope.environment,
    hertzbeat_entity_id: scope.entityId,
    hertzbeat_collector_id: scope.collectorId,
    service_instance_id: scope.instance,
    http_route: scope.endpoint
  };
}

function mergedFilter(filter: string, proposed: Record<string, string>, locks: MetricAskLocks) {
  let result = filter;
  for (const [key, value] of Object.entries(proposed)) {
    if (key === '__name__' || key === 'hertzbeat_workspace_id') return undefined;
    if (locks[key] === value) continue;
    if (locks[key] !== undefined) return undefined;
    const previous = readMetricMatchers(result)?.filter(item => item.field === key);
    if (previous?.length && previous.every(item => item.operator === '=' && item.value === value)) continue;
    const next = addMetricMatcher(result, { field: key, operator: '=', value });
    if (next === undefined) return undefined;
    result = next;
  }
  return result;
}

export function applyMetricAsk(
  plan: MetricPlan,
  ref: string,
  suggestion: z.infer<typeof proposedRow>,
  locks: MetricAskLocks
) {
  const row = plan.queries.find(item => item.refId === ref);
  if (!row) return undefined;
  const metricFilter = mergedFilter(row.metricFilter ?? '', suggestion.filters, locks);
  if (metricFilter === undefined) return undefined;
  return updateMetricQueryRow(plan, ref, {
    metric: suggestion.metric,
    ...(metricFilter && { metricFilter }),
    ...(suggestion.aggregation && { aggregation: suggestion.aggregation }),
    ...(suggestion.groupBy.length && { groupBy: suggestion.groupBy.join(',') })
  });
}
