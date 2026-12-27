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

import { skipToken, useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';

import { useSharedTimeOptional } from '@/shared/time';

import { loadTraceInvestigation } from '../api/explore-investigation-api';
import { ExploreInvestigationContractError } from '../api/explore-investigation-schema';
import type { TraceInvestigationViewState } from '../model/explore-investigation-contract';
import { exploreInvestigationRoute } from '../model/explore-investigation-model';
import { createTraceInvestigationPersesResults } from '../model/explore-investigation-perses-model';
import { traceServiceScope } from '../model/trace-service-evidence';
import { exploreQueryContext, type TraceExploreQuery } from '../model/explore-model';
import { exploreQueryKeys } from './explore-query-keys';
import { useTraceServiceEvidence } from './use-trace-service-evidence';

export function useTraceInvestigationController(query: TraceExploreQuery) {
  const { session } = useSession();
  const authenticated = session?.authenticated === true;
  const identity = JSON.stringify(
    session ? [session.authenticated, session.username, session.workspaceId, session.roles] : []
  );
  const route = exploreInvestigationRoute(query);
  const traceRoute = route.kind === 'trace' ? route : undefined;
  const refreshRevision = useSharedTimeOptional()?.refreshRevision ?? 0;
  const ownerKey = traceRoute ? traceEvidenceKey(identity, query, traceRoute, undefined, refreshRevision) : undefined;
  const request = useQuery({
    queryKey: traceRoute
      ? traceEvidenceKey(identity, query, traceRoute, traceRoute.spanId, refreshRevision)
      : ['explore-investigation', 'trace', 'inactive'],
    queryFn: traceRoute
      ? ({ signal }) =>
          loadTraceInvestigation(
            traceRoute.traceId,
            traceRoute.spanId,
            traceRoute.window,
            signal,
            query.source,
            exploreQueryContext(query)
          )
      : skipToken,
    retry: false,
    enabled: authenticated,
    placeholderData: (previous, previousQuery) =>
      ownerKey && sameEvidenceOwner(ownerKey, previousQuery?.queryKey) ? previous : undefined,
    staleTime: 30_000
  });
  const state = traceInvestigationState(query, route, request);
  const evidenceCurrent = authenticated && !request.isPlaceholderData && !request.isFetching && !request.error;
  const needs = supportingEvidenceNeeds(query, state);
  const supportingEvidence = useTraceServiceEvidence(needs, identity, refreshRevision, evidenceCurrent);
  return {
    state,
    evidenceCurrent,
    supportingEvidence,
    evidenceIdentity: JSON.stringify(ownerKey),
    refetch: () => {
      supportingEvidence.refresh();
      return traceRoute ? request.refetch().then(() => undefined) : Promise.resolve();
    }
  };
}

function traceEvidenceKey(
  identity: string,
  query: TraceExploreQuery,
  route: Extract<ReturnType<typeof exploreInvestigationRoute>, { kind: 'trace' }>,
  spanId: string | undefined,
  revision: number
) {
  return [
    identity,
    ...exploreQueryKeys.traceInvestigation(
      exploreQueryContext(query),
      route.window,
      route.traceId,
      spanId,
      revision,
      query.source
    )
  ];
}

function supportingEvidenceNeeds(query: TraceExploreQuery, state: TraceInvestigationViewState) {
  if (query.source === 'self' || state.kind !== 'ready') return { scope: undefined, metrics: false, red: false };
  const metrics = state.snapshot.metrics.state !== 'ready';
  const red = state.snapshot.red.state !== 'ready';
  return { scope: metrics || red ? traceServiceScope(state.snapshot) : undefined, metrics, red };
}

function sameEvidenceOwner(current: readonly unknown[], previous: readonly unknown[] | undefined) {
  if (!previous) return false;
  const stripSelection = (key: readonly unknown[]) =>
    key.map((part, index) =>
      index === key.length - 1 && part && typeof part === 'object' && 'traceId' in part
        ? { traceId: part.traceId, ...('source' in part ? { source: part.source } : {}) }
        : part
    );
  return JSON.stringify(stripSelection(current)) === JSON.stringify(stripSelection(previous));
}

function traceInvestigationState(
  query: TraceExploreQuery,
  route: ReturnType<typeof exploreInvestigationRoute>,
  request: {
    data?: Awaited<ReturnType<typeof loadTraceInvestigation>> | undefined;
    error: Error | null;
  }
): TraceInvestigationViewState {
  if (route.kind === 'inactive') return { kind: 'inactive' };
  if (route.kind !== 'trace') return { kind: 'invalid' };
  if (request.error) {
    return {
      kind: request.error instanceof ExploreInvestigationContractError ? 'contract_error' : 'unavailable',
      route
    };
  }
  if (!request.data) return { kind: 'loading', route };
  return {
    kind: 'ready',
    route,
    snapshot: request.data,
    perses: createTraceInvestigationPersesResults(query, request.data)
  };
}
