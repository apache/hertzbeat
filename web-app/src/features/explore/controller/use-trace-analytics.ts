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

import { useEffect, useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  buildTraceAnalyticsPath,
  loadTraceAnalytics,
  type TraceAnalyticsRequest
} from '../api/explore-trace-analytics-api';
import { TraceOperationIncompatibleError } from '../model/explore-trace-operation-error';
import { classifyExploreSignalError } from '../api/explore-signal-api-model';
import { exploreHandoffState, exploreUsesExactWindow, type ExploreQuery } from '../model/explore-model';
import { sharedTraceCoverage } from '../model/explore-trace-coverage';
import { visibleTraceTable, type ExplorePageResultState } from '../model/explore-result-model';
import type { TraceFacetField } from '../model/explore-trace-analytics';
import { exploreQueryKeys } from './explore-query-keys';
import { loadAuthorizedEvidence } from './load-authorized-evidence';
import { draftFromQuery, type ExploreSubmissionDraft } from '../model/explore-submission-model';
import { useTraceFacetSelection } from './use-trace-facet-selection';
import { useTraceView } from './use-trace-view';
import type { TraceLoad } from '../model/explore-trace-analytics';
export function useTraceAnalytics(
  query: ExploreQuery,
  result: ExplorePageResultState,
  onViewChange: (encoded: string) => void,
  draft: ExploreSubmissionDraft = draftFromQuery(query)
) {
  const facetSelection = useTraceFacetSelection(query, draft);
  const view = useTraceView(
    query.signal === 'traces' ? query : { signal: 'traces', timeRange: query.timeRange },
    onViewChange
  );
  const [field, onFieldChange] = useState<TraceFacetField>('serviceName');
  const window = traceAnalyticsWindow(query, result);
  const { enabled, revision } = analyticsScope(query, result, !!window && !view.invalid);
  const { population, mode, groupBy } = view.view;
  const path = (request: TraceAnalyticsRequest) =>
    enabled && query.signal === 'traces' && window ? buildTraceAnalyticsPath(query, window, request) : '';
  const refresh = result.kind === 'refreshing';
  const histogramRequest = { kind: 'histogram' as const, population },
    facetRequest = { kind: 'facets' as const, population, field };
  const groupRequest = { kind: 'groups' as const, population, field: groupBy },
    spanRequest = { kind: 'spans' as const, population: 'matched_spans' as const };
  const histogram = useAnalyticsRequest(path(histogramRequest), histogramRequest, enabled, refresh, revision);
  const facets = useAnalyticsRequest(path(facetRequest), facetRequest, enabled, refresh, revision);
  const groups = useAnalyticsRequest(path(groupRequest), groupRequest, enabled && mode === 'groups', refresh, revision);
  const spans = useAnalyticsRequest(
    path(spanRequest),
    spanRequest,
    enabled && mode === 'list' && population === 'matched_spans',
    refresh,
    revision
  );
  const shared = sharedTraceCoverage(facets, histogram, visibleTraceTable(result, mode, groups, spans));
  return { view, histogram, facets, groups, spans, field, onFieldChange, window, facetSelection, shared };
}
function analyticsScope(query: ExploreQuery, result: ExplorePageResultState, validView: boolean) {
  if (
    !validView ||
    query.signal !== 'traces' ||
    query.traceStructure !== undefined ||
    exploreHandoffState(query) === 'invalid'
  )
    return { enabled: false };
  if (query.traceOperation === undefined) return { enabled: result.kind !== 'invalid' && result.kind !== 'permission' };
  // A fixed time range alone does not prove that the operation set was applied.
  return (result.kind === 'ready' || result.kind === 'empty') && result.signal === 'traces'
    ? { enabled: true, revision: result.revision }
    : { enabled: false };
}
function useAnalyticsRequest<K extends TraceAnalyticsRequest['kind']>(
  path: string,
  request: TraceAnalyticsRequest & { kind: K },
  enabled: boolean,
  refreshing: boolean,
  revision: number | undefined
) {
  const query = useQuery({
    queryKey:
      revision === undefined
        ? exploreQueryKeys.traceAnalytics(path)
        : [...exploreQueryKeys.traceAnalytics(path), revision],
    enabled,
    retry: false,
    staleTime: revision === undefined ? 60_000 : 0,
    refetchOnWindowFocus: false,
    queryFn: context => loadAuthorizedEvidence(context, signal => loadTraceAnalytics(path, request, signal))
  });
  const { refetch } = query;
  useEffect(() => {
    if (enabled && refreshing) void refetch();
  }, [enabled, refreshing, refetch]);
  return {
    ...traceLoadState(query, enabled, revision !== undefined),
    retry: () => {
      if (enabled) void refetch();
    }
  };
}
function traceLoadState<T>(result: UseQueryResult<T>, enabled: boolean, typed: boolean): TraceLoad<T> {
  if (!enabled) return { state: 'idle' };
  if (result.isError && classifyExploreSignalError(result.error) === 'permission') return { state: 'permission' };
  const data =
    result.data === undefined || (typed && (result.isFetching || result.isError)) ? {} : { data: result.data };
  if (result.isFetching || result.isPending) return { state: 'loading', ...data };
  if (result.isError)
    return { state: 'error', incompatible: result.error instanceof TraceOperationIncompatibleError, ...data };
  return { state: 'ready', data: result.data };
}
function traceAnalyticsWindow(query: ExploreQuery, result: ExplorePageResultState) {
  if (exploreUsesExactWindow(query)) return { from: query.start!, to: query.end! };
  const evidence = result.kind === 'refreshing' || result.kind === 'stale_error' ? result.evidence : result;
  return 'window' in evidence && 'signal' in evidence && evidence.signal === 'traces' ? evidence.window : undefined;
}
