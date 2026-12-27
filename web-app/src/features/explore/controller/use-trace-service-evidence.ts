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

import { skipToken, useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import { useState } from 'react';
import { loadServiceObservation } from '@/features/services';
import { loadTraceServiceMetric, loadTraceServiceMetricCandidates } from '../api/trace-service-metrics-api';
import { classifyExploreSignalError } from '../api/explore-signal-api-model';
import {
  type TraceServiceMetrics,
  type TraceServiceMetricResult,
  type TraceServiceEvidenceControls,
  type TraceServiceRed,
  type TraceServiceScope
} from '../model/trace-service-evidence';
import { exploreQueryKeys } from './explore-query-keys';

type ServiceEvidenceNeeds = { scope: TraceServiceScope | undefined; metrics: boolean; red: boolean };

export function useTraceServiceEvidence(
  needs: ServiceEvidenceNeeds,
  identity: string,
  revision: number,
  current: boolean
): TraceServiceEvidenceControls & { refresh: () => void } {
  const { scope, metrics, red } = needs;
  const [expanded, setExpanded] = useState(false);
  const active = expanded && current;
  const { refresh, ...items } = useTraceMetricQueries(metrics ? scope : undefined, identity, revision, active);
  const observed = useTraceServiceRedQuery(red ? scope : undefined, identity, revision, active);
  return {
    metrics: expanded && scope && metrics ? { ...items, scope } : undefined,
    red: expanded && scope && red ? observed.state : undefined,
    setExpanded: scope ? setExpanded : undefined,
    refresh: () => {
      refresh();
      if (active && scope && red) void observed.refetch();
    }
  };
}

function useTraceMetricQueries(
  scope: TraceServiceScope | undefined,
  identity: string,
  revision: number,
  active: boolean
) {
  const [choice, setChoice] = useState<{ owner: string; name: string }>();
  const owner = JSON.stringify([identity, scope]);
  const candidates = useQuery({
    queryKey: exploreQueryKeys.traceServiceEvidence(identity, scope, revision, 'candidates'),
    queryFn: scope ? ({ signal }) => loadTraceServiceMetricCandidates(scope, signal) : skipToken,
    enabled: active,
    retry: false
  });
  const names = active && !candidates.error ? (candidates.data ?? []) : [];
  const selected = choice?.owner === owner && names.includes(choice.name) ? choice.name : names[0];
  const metric = useQuery({
    queryKey: exploreQueryKeys.traceServiceEvidence(identity, scope, revision, 'samples', selected),
    queryFn: scope && selected ? ({ signal }) => loadTraceServiceMetric(scope, selected, signal) : skipToken,
    enabled: active,
    retry: false
  });
  return {
    candidates: names,
    selected,
    select: (name: string) => setChoice({ owner, name }),
    state: metricState(active, candidates, selected, metric),
    refresh: () => {
      if (!active || !scope) return;
      void candidates.refetch();
      if (selected) void metric.refetch();
    }
  };
}

function useTraceServiceRedQuery(
  scope: TraceServiceScope | undefined,
  identity: string,
  revision: number,
  active: boolean
) {
  const { session } = useSession();
  const workspaceId = session?.workspaceId;
  const request = useQuery({
    queryKey: exploreQueryKeys.traceServiceEvidence(identity, scope, revision, 'red'),
    queryFn:
      scope && workspaceId
        ? ({ signal }) =>
            loadServiceObservation(
              {
                ...scope,
                serviceNamespace: scope.serviceNamespace ?? undefined,
                environment: scope.environment ?? undefined
              },
              workspaceId,
              signal
            )
        : skipToken,
    enabled: active,
    retry: false
  });
  return { state: observedRedState(active, request), refetch: request.refetch };
}

function observedRedState(
  active: boolean,
  request: {
    isFetching: boolean;
    data?: Awaited<ReturnType<typeof loadServiceObservation>> | undefined;
    error: Error | null;
  }
): TraceServiceRed {
  if (!active || request.isFetching) return { state: 'loading' };
  if (request.error) return { state: 'unavailable', reason: serviceReadFailure(request.error) };
  if (request.data === undefined) return { state: 'loading' };
  return request.data?.summary
    ? { state: 'ready', reason: 'observed', summary: request.data.summary }
    : { state: 'empty', reason: 'no_data' };
}

function metricState(
  evidenceCurrent: boolean,
  candidates: { isFetching: boolean; error: Error | null; data?: string[] | undefined },
  name: string | undefined,
  metric: { isFetching: boolean; error: Error | null; data?: TraceServiceMetricResult | undefined }
): TraceServiceMetrics['state'] {
  if (!evidenceCurrent || candidates.isFetching) return { state: 'loading' };
  const error = candidates.error ?? metric.error;
  if (error) return { state: 'unavailable', reason: serviceReadFailure(error) };
  if (!candidates.data) return { state: 'loading' };
  if (!name) return { state: 'empty' };
  return metric.isFetching || !metric.data ? { state: 'loading' } : metric.data;
}

function serviceReadFailure(error: Error) {
  const kind = classifyExploreSignalError(error);
  if (kind === 'permission') return 'permission_denied';
  return kind === 'contract_error' ? 'malformed_data' : 'storage_unavailable';
}
