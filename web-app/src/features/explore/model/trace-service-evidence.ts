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

import { metricPoints } from '@/platform/perses';
import type {
  InvestigationBlock,
  InvestigationPersesResults,
  TraceInvestigationSnapshot
} from './explore-investigation-contract';
import { traceInvestigationIdentity } from './explore-investigation-handoff-model';
import type { MetricConsole } from './explore-signal-contract';
import { metricResultState } from './explore-signal-model';

export type TraceServiceScope = {
  serviceName: string;
  serviceNamespace: string | null;
  environment: string | null;
  start: number;
  end: number;
};

type MetricPanel = InvestigationPersesResults['metrics'][number];

export type TraceServiceMetricResult =
  | { state: 'ready'; panel: MetricPanel }
  | { state: 'empty' }
  | { state: 'unavailable'; reason: InvestigationBlock['reason'] };

export type TraceServiceMetrics = {
  scope: TraceServiceScope;
  state: TraceServiceMetricResult | { state: 'loading' };
  candidates: string[];
  selected: string | undefined;
  select: (name: string) => void;
};

export type TraceServiceRed =
  | { state: 'loading' }
  | { state: 'ready'; reason: 'observed'; summary: NonNullable<TraceInvestigationSnapshot['red']['summary']> }
  | { state: 'empty' | 'unavailable'; reason: InvestigationBlock['reason'] };

export type TraceServiceEvidenceControls = {
  metrics: TraceServiceMetrics | undefined;
  red: TraceServiceRed | undefined;
  setExpanded: ((open: boolean) => void) | undefined;
};

export function traceServiceScope(snapshot: TraceInvestigationSnapshot): TraceServiceScope | undefined {
  const identity = traceInvestigationIdentity(snapshot);
  if (!identity) return undefined;
  return {
    serviceName: identity.serviceName,
    serviceNamespace: identity.serviceNamespace,
    environment: identity.deploymentEnvironment,
    ...snapshot.window
  };
}

export function matchesTraceServiceContext(scope: TraceServiceScope, context: MetricConsole['context']) {
  return (
    context?.serviceName === scope.serviceName &&
    context.serviceNamespace === scope.serviceNamespace &&
    context.environment === scope.environment &&
    context.start === scope.start &&
    context.end === scope.end
  );
}

export function traceServiceMetricResult(
  scope: TraceServiceScope,
  metric: string,
  response: MetricConsole
): TraceServiceMetricResult {
  if (!response.context) return { state: 'unavailable', reason: 'storage_unavailable' };
  if (!matchesTraceServiceContext(scope, response.context)) return { state: 'unavailable', reason: 'malformed_data' };
  const result = metricResultState(response);
  if (result.kind === 'empty') return { state: 'empty' };
  if (result.kind !== 'ready') {
    return {
      state: 'unavailable',
      reason: result.kind === 'contract_error' ? 'malformed_data' : 'storage_unavailable'
    };
  }
  const series = result.series
    .map(item => ({ ...item, points: metricPoints(item) }))
    .filter(item => item.points.length > 0);
  if (series.length === 0) return { state: 'empty' };
  if (series.some(item => !matchesTraceMetricSeries(scope, item))) {
    return { state: 'unavailable', reason: 'malformed_data' };
  }
  const timeWindow = { from: scope.start, to: scope.end };
  return {
    state: 'ready',
    panel: {
      query: {
        signal: 'metrics',
        queryKind: 'time-series',
        context: {
          serviceName: scope.serviceName,
          serviceNamespace: scope.serviceNamespace ?? undefined,
          environment: scope.environment ?? undefined
        },
        metric: { name: metric },
        timeWindow
      },
      outcome: { state: 'ready', truncated: 'unknown', data: { series, timeWindow, source: response.datasource } }
    }
  };
}

function matchesTraceMetricSeries(
  scope: TraceServiceScope,
  { labels, points }: { labels: Record<string, string>; points: Array<{ timestamp: number }> }
) {
  return (
    labels.service_name === scope.serviceName &&
    (labels.service_namespace || null) === scope.serviceNamespace &&
    (labels.deployment_environment_name || null) === scope.environment &&
    points.every(({ timestamp }) => timestamp >= scope.start && timestamp <= scope.end)
  );
}
