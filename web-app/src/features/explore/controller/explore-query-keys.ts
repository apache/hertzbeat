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

import { scopedQueryKey, queryContextScopeKey, type ExactTimeWindow, type QueryContext } from '@/shared/query-context';

import { exploreQueryContext, exploreUsesExactWindow, type ExploreQuery } from '../model/explore-model';

import type { ExploreLogPreferenceScope } from '../model/explore-log-display-preferences';
import type { QueryActivity } from '../model/explore-metric-inventory';

const traceAnalyticsRootKey = ['explore-trace-analytics'] as const;
const historyRootKey = ['explore-history'] as const;

export const exploreQueryKeys = {
  incidentDirectories: (workspace: string) => ['incident-directory', workspace] as const,
  incidentDirectory: (workspace: string, page: number) =>
    [...exploreQueryKeys.incidentDirectories(workspace), page] as const,
  incidentDocument: (workspace: string, key: string) => ['incident-document', workspace, key] as const,
  telemetrySources: (identity: string) => ['explore-telemetry-sources', identity] as const,
  logSourceTrend: (query: ExploreQuery, window: ExactTimeWindow | undefined, refreshRevision: number) =>
    ['explore-log-source-trend', exploreQueryKeys.history(query, window, refreshRevision), refreshRevision] as const,
  serviceRuntime: (kind: 'inventory' | 'series', identity: string, query: ExploreQuery, revision: number) =>
    ['explore-service-runtime', kind, identity, query, revision] as const,
  referenceTables: (owner: string) => ['explore-metric-reference-tables', owner] as const,
  referenceTable: (owner: string, name: string) => [...exploreQueryKeys.referenceTables(owner), name] as const,
  logInsights: (actor: ExploreLogPreferenceScope, path: string, revision: number, total: number) =>
    ['explore-log-insights', actor, path, revision, total] as const,
  logPatterns: (path: string, revision: number) => ['explore-log-patterns', path, revision] as const,
  logCalculated: (path: string, revision: number) => ['explore-log-calculated', path, revision] as const,
  traceStructureAnalysis: (path: string, revision: number) =>
    ['explore-trace-structure-analysis', path, revision] as const,
  logTransactions: (path: string, revision: number) => ['explore-log-transactions', path, revision] as const,
  logTransactionDetail: (path: string) => ['explore-log-transaction-detail', path] as const,
  logComparison: (request: unknown) => ['explore', 'log-comparison', request] as const,
  logQuerySet: (request: unknown) => ['explore', 'log-query-set', request] as const,
  logAnalysis: (path: string) => ['explore-log-analysis', path] as const,
  traceAnalyticsRoot: traceAnalyticsRootKey,
  traceAnalytics: (path: string) => [...traceAnalyticsRootKey, path] as const,
  logFacetCatalog: (workspace: string, username: string) => ['explore-log-facet-catalog', workspace, username] as const,
  logFacets: (path: string) => ['explore-log-facets', path] as const,
  logFacetValues: (source: 'a' | 'b', path: string) => ['explore-log-facet-values', source, path] as const,
  logCalculatedFacet: (request: unknown) => ['explore-log-calculated-facet', request] as const,
  logCalculatedAnalysis: (request: unknown, revision: number) =>
    ['explore-log-calculated-analysis', request, revision] as const,
  historyRoot: historyRootKey,
  derivedMetricRoot: (workspace: string) => ['explore-derived-metrics', workspace] as const,
  derivedMetricPage: (workspace: string, after: string) =>
    [...exploreQueryKeys.derivedMetricRoot(workspace), after] as const,
  metricExemplars: (path: string, identity: string, revision: number) =>
    ['explore-metric-exemplars', path, identity, revision] as const,
  metricGovernanceRoot: ['explore-metric-governance'] as const,
  metricPercentiles: (owner: string, source: string, name: string) =>
    [...exploreQueryKeys.metricGovernanceRoot, owner, source, name] as const,
  metricTagPolicyRoot: ['explore-metric-tag-policy'] as const,
  metricTagPolicy: (owner: string, proposal: unknown) =>
    [...exploreQueryKeys.metricTagPolicyRoot, owner, proposal] as const,
  metricCardinality: (identity: string, query: ExploreQuery, window: ExactTimeWindow) =>
    ['explore-metric-cardinality', identity, query, window] as const,
  metricUsage: (metric: string, kind: string, identity: string) =>
    ['explore-metric-usage', identity, metric, kind] as const,
  metricInventoryColumns: (owner: string) => ['explore-metric-inventory-columns', owner] as const,
  metricLabelsRoot: ['explore-metric-labels'] as const,
  metricLabels: (path: string, identity: string) => [...exploreQueryKeys.metricLabelsRoot, path, identity] as const,
  logScopeSuggestions: (request: unknown) => ['explore-log-scope-suggestions', request] as const,
  metricInventoryScope: (query: ExploreQuery) =>
    [
      'explore-metric-inventory',
      { context: queryContextScopeKey(exploreQueryContext(query)), source: query.source ?? 'external' }
    ] as const,
  metricInventory: (
    query: ExploreQuery,
    window: ExactTimeWindow,
    identity: string,
    search: string,
    limit: number,
    refreshRevision = 0,
    activity?: QueryActivity
  ) =>
    [
      ...scopedQueryKey(
        exploreQueryKeys.metricInventoryScope(query),
        exploreQueryContext(query),
        window,
        refreshRevision
      ),
      { identity, search, limit, source: query.source ?? 'external', activity }
    ] as const,
  traceServiceEvidence: (
    identity: string,
    scope: unknown,
    revision: number,
    kind: 'candidates' | 'samples' | 'red',
    metric?: string
  ) => ['explore-investigation', 'service-evidence', identity, scope, revision, kind, metric] as const,
  traceInvestigation: (
    context: QueryContext,
    window: ExactTimeWindow,
    traceId: string,
    spanId: string | undefined,
    refreshRevision: number,
    source?: string
  ) =>
    [
      ...scopedQueryKey(['explore-investigation', 'trace'], context, window, refreshRevision),
      { traceId, spanId, source: source ?? 'external' }
    ] as const,
  logResourceContext: (
    actor: ExploreLogPreferenceScope | undefined,
    uid: string,
    source: string | undefined,
    window: ExactTimeWindow,
    revision: number
  ) => ['explore-log-resource-context', actor, source ?? 'external', uid, window.from, window.to, revision] as const,
  logInvestigation: (
    reader: ExploreLogPreferenceScope,
    context: QueryContext,
    window: ExactTimeWindow,
    logRecordUid: string,
    refreshRevision: number,
    source?: string
  ) =>
    [
      ...scopedQueryKey(['explore-investigation', 'log'], context, window, refreshRevision),
      { reader, logRecordUid, source: source ?? 'external' }
    ] as const,
  logFindings: (workspace: string, reader: string) => ['log-findings', workspace, reader] as const,
  logFindingsPage: (workspace: string, reader: string, page: number) =>
    [...exploreQueryKeys.logFindings(workspace, reader), page] as const,
  history: (query: ExploreQuery, window: ExactTimeWindow | undefined, refreshRevision: number) =>
    [
      ...scopedQueryKey(historyRootKey, exploreQueryContext(query), window, refreshRevision),
      ...historyRequestIdentity(query)
    ] as const
};

function historyRequestIdentity(query: ExploreQuery) {
  // An exact window owns the request timestamps; the route preset matters only for a relative request.
  const relativeTimeRange = exploreUsesExactWindow(query) ? undefined : query.timeRange;
  if (query.signal === 'metrics') return metricHistoryIdentity(query, relativeTimeRange);
  if (query.signal === 'logs')
    return [
      'logs',
      {
        source: query.source ?? 'external',
        sort: query.sort ?? 'newest',
        logSort: query.logSort,
        relativeTimeRange,
        query: query.query,
        traceId: query.traceId,
        spanId: query.spanId,
        searchSyntax: query.searchSyntax,
        logCalculatedV2: query.logCalculatedV2,
        logSubquery: query.logSubquery,
        logReferenceJoin: query.logReferenceJoin,
        logGroupSelection: query.logGroupSelection,
        logNumericRange: query.logNumericRange,
        severityText: query.severityText,
        severityCategory: query.severityCategory,
        resourceFilter: query.resourceFilter,
        attributeFilter: query.attributeFilter,
        hideInternal: query.hideInternal,
        hideNoise: query.hideNoise,
        pageIndex: query.pageIndex
      }
    ] as const;
  return [
    'traces',
    {
      source: query.source ?? 'external',
      relativeTimeRange,
      query: query.query,
      traceId: query.traceId,
      traceSearchId: query.traceSearchId,
      traceOperation: query.traceOperation,
      spanId: query.spanId,
      traceStructure: query.traceStructure,
      resourceFilter: query.resourceFilter,
      attributeFilter: query.attributeFilter,
      minDurationMs: query.minDurationMs,
      maxDurationMs: query.maxDurationMs,
      errorOnly: query.errorOnly,
      sort: query.sort ?? 'newest',
      endExclusive: query.endExclusive,
      spanScope: query.spanScope,
      hideInternal: query.hideInternal,
      pageIndex: query.pageIndex
    }
  ] as const;
}

function metricHistoryIdentity(
  query: Extract<ExploreQuery, { signal: 'metrics' }>,
  relativeTimeRange: string | undefined
) {
  return [
    'metrics',
    {
      source: query.source ?? 'external',
      relativeTimeRange,
      query: query.query,
      operationName: query.operationName,
      metricPlan: query.metricPlan,
      metricFilter: query.metricFilter,
      groupBy: query.groupBy,
      aggregation: query.aggregation,
      temporalAggregation: query.temporalAggregation,
      step: query.step
    }
  ] as const;
}
