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

import { selectionTimeControl } from '@/shared/query-context/metric-outlier-function';
import { queryLogAnalysis, type LogAnalysisEvidence } from '../logs/log-analysis-query';

import { loadHertzBeatTraceAnalytics } from './hertzbeat-trace-analytics-client';
import type { TraceSpanPage, TraceGroups } from './hertzbeat-trace-analytics-schema';
import { queryNativeMonitorMetric } from './native-monitor-metric';
import { queryMetricComposition, type MetricReadOutcome } from './hertzbeat-metric-composition';
import type { MetricComposition } from '../metrics/metric-composition';
import { ApiMessageError, apiMessageGet } from '@/core/http/api-message';

import {
  hertzBeatQuerySchema,
  type HertzBeatLogTableQuery,
  type HertzBeatLogAnalysisQuery,
  type HertzBeatMetricQuery,
  type HertzBeatMetricCompositionQuery,
  type HertzBeatQuery,
  type HertzBeatQueryFailure,
  type HertzBeatQueryOutcome,
  type HertzBeatTraceGanttQuery,
  type HertzBeatTraceSpansQuery,
  type HertzBeatTraceGroupsQuery,
  type HertzBeatTraceTableQuery
} from './hertzbeat-query-contract';
import {
  HertzBeatResponseContractError,
  HertzBeatResponseStateError,
  parseLogTable,
  parseMetricResponse,
  parseTraceGantt,
  parseTraceTable,
  type HertzBeatLogRow,
  type HertzBeatMetricData,
  type HertzBeatTableData,
  type HertzBeatTraceDetail,
  type HertzBeatTraceRow
} from './hertzbeat-query-schema';

export { HERTZBEAT_QUERY_LIMITS } from './hertzbeat-query-contract';

const DEFAULT_TABLE_LIMIT = 100;

type QueryOptions = { signal?: AbortSignal | undefined };
type SignalReadOptions = QueryOptions & { source?: string | undefined };

export function queryHertzBeatData(
  query: HertzBeatLogAnalysisQuery,
  options?: QueryOptions
): Promise<HertzBeatQueryOutcome<LogAnalysisEvidence>>;
export function queryHertzBeatData(
  query: HertzBeatMetricCompositionQuery,
  options?: QueryOptions
): Promise<HertzBeatQueryOutcome<MetricComposition>>;
export function queryHertzBeatData(query: HertzBeatMetricQuery, options?: QueryOptions): Promise<MetricReadOutcome>;
export function queryHertzBeatData(
  query: HertzBeatLogTableQuery,
  options?: SignalReadOptions
): Promise<HertzBeatQueryOutcome<HertzBeatTableData<HertzBeatLogRow>>>;
export function queryHertzBeatData(
  query: HertzBeatTraceSpansQuery,
  options?: QueryOptions
): Promise<HertzBeatQueryOutcome<TraceSpanPage>>;
export function queryHertzBeatData(
  query: HertzBeatTraceGroupsQuery,
  options?: QueryOptions
): Promise<HertzBeatQueryOutcome<TraceGroups>>;
export function queryHertzBeatData(
  query: HertzBeatTraceTableQuery,
  options?: SignalReadOptions
): Promise<HertzBeatQueryOutcome<HertzBeatTableData<HertzBeatTraceRow>>>;
export function queryHertzBeatData(
  query: HertzBeatTraceGanttQuery,
  options?: SignalReadOptions
): Promise<HertzBeatQueryOutcome<HertzBeatTraceDetail>>;
export async function queryHertzBeatData(
  query: HertzBeatQuery,
  options: SignalReadOptions = {}
): Promise<HertzBeatQueryOutcome<unknown>> {
  const parsed = hertzBeatQuerySchema.safeParse(query);
  if (!parsed.success) return failure('invalid_request');
  if (
    options.source !== undefined &&
    (!['external', 'self'].includes(options.source) || !['table', 'gantt'].includes(parsed.data.queryKind))
  )
    return failure('invalid_request');
  try {
    return await executeQuery(parsed.data, options);
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('Aborted', 'AbortError');
    return mapFailure(error);
  }
}

async function executeQuery(
  query: HertzBeatQuery,
  { signal, source }: SignalReadOptions
): Promise<HertzBeatQueryOutcome<unknown>> {
  if (query.signal === 'metrics' && query.queryKind === 'composition')
    return queryMetricComposition(query, scalar => queryHertzBeatData(scalar, { signal }), signal);
  if (query.signal === 'metrics') {
    if (query.metric.monitor) return queryNativeMonitorMetric(query, signal);
    return metricOutcome(
      parseMetricResponse(
        await request(buildMetricPath(query), signal),
        query.timeWindow,
        query.metric.seriesOutliers ?? query.metric.seriesRank,
        query.metric
      )
    );
  }
  if (query.signal === 'logs') return executeLogs(query, signal, source);
  if (query.queryKind === 'spans' || query.queryKind === 'groups') return executeTraceAnalytics(query, signal);
  if (query.queryKind === 'table') return executeTraceTable(query, signal, source);
  const data = parseTraceGantt(
    await request(buildTraceGanttPath(query, source), signal),
    query.traceId,
    query.spanId,
    query.timeWindow
  );
  return data ? { state: 'ready', data, truncated: data.partial === true } : { state: 'empty', truncated: false };
}

function metricOutcome(data: HertzBeatMetricData | undefined): MetricReadOutcome {
  if (!data) return { state: 'empty', truncated: false };
  if (data.series.some(series => series.points.some(point => point.value !== null))) {
    return { state: 'ready', data, truncated: 'unknown' };
  }
  // An empty chart can still supply reported NaN timestamps to a formula such as clamp_min.
  return {
    state: 'empty',
    data: { ...data, series: data.series.filter(series => series.points.length) },
    truncated: false
  };
}

async function executeLogs(
  query: HertzBeatLogTableQuery | HertzBeatLogAnalysisQuery,
  signal?: AbortSignal,
  source?: string
): Promise<HertzBeatQueryOutcome<unknown>> {
  if (query.logCalculatedV2) return failure('invalid_request');
  if (query.queryKind === 'analysis') {
    const params = new URLSearchParams(buildLogTablePath(query, query.limit ?? DEFAULT_TABLE_LIMIT).split('?')[1]);
    if (query.logGroupSelection) params.set('logGroupSelection', JSON.stringify(query.logGroupSelection));
    return queryLogAnalysis(query, params, signal);
  }
  const limit = query.limit ?? DEFAULT_TABLE_LIMIT;
  const data = parseLogTable(await request(buildLogTablePath(query, limit, source), signal), limit);
  return data
    ? { state: 'ready', data, truncated: data.total > data.rows.length }
    : { state: 'empty', truncated: false };
}

async function executeTraceAnalytics(
  query: HertzBeatTraceSpansQuery | HertzBeatTraceGroupsQuery,
  signal?: AbortSignal
) {
  const params = new URLSearchParams(buildTraceTablePath(query, query.limit ?? 20).split('?')[1]);
  if (query.queryKind === 'spans') {
    params.set('population', 'matched_spans');
    const data = await loadHertzBeatTraceAnalytics(
      `/api/traces/spans?${params}`,
      { kind: 'spans', population: 'matched_spans' },
      signal
    );
    return analyticsOutcome(data);
  }
  for (const key of ['sort', 'pageIndex', 'pageSize']) params.delete(key);
  params.set('population', query.population);
  params.set('groupBy', query.groupBy);
  params.set('orderBy', query.orderBy ?? 'count-desc');
  params.set('limit', String(query.limit ?? 20));
  const data = await loadHertzBeatTraceAnalytics(
    `/api/traces/stats/groups?${params}`,
    { kind: 'groups', population: query.population, field: query.groupBy, orderBy: query.orderBy ?? 'count-desc' },
    signal
  );
  return analyticsOutcome(data);
}

async function executeTraceTable(
  query: HertzBeatTraceTableQuery,
  signal?: AbortSignal,
  source?: string
): Promise<HertzBeatQueryOutcome<HertzBeatTableData<HertzBeatTraceRow>>> {
  const limit = query.limit ?? DEFAULT_TABLE_LIMIT;
  const data = parseTraceTable(await request(buildTraceTablePath(query, limit, source), signal), limit);
  const truncated = data.total > data.rows.length ? true : (data.query?.truncated ?? 'unknown');
  const { query: metadata, ...table } = data;
  const coverage = metadata ? { query: metadata } : {};
  return data.rows.length > 0
    ? { state: 'ready', data: table, truncated, ...coverage }
    : { state: 'empty', truncated, ...coverage };
}

function request(path: string, signal?: AbortSignal) {
  return apiMessageGet(path, { signal: signal ?? null });
}

function buildMetricPath(query: HertzBeatMetricQuery) {
  const params = baseParams(query, true);
  params.set('query', query.metric.name);
  set(params, 'semantic_mode', query.metric.semantic_mode);
  if (query.metric.referenceJoin) params.set('referenceJoin', JSON.stringify(query.metric.referenceJoin));
  set(params, 'aggregation', query.metric.aggregation);
  set(
    params,
    'temporalAggregation',
    selectionTimeControl(query.metric.seriesOutliers ?? query.metric.seriesRank, query.metric.temporalAggregation)
  );
  setNumber(params, 'step', query.metric.stepSeconds);
  setNumber(params, 'limit', query.limit);
  set(params, 'operationName', query.metric.operationName);
  set(params, 'filter', query.metric.metricFilter);
  set(params, 'groupBy', query.metric.groupBy);
  return `/api/ingestion/otlp/metrics/console?${params.toString()}`;
}

function buildLogTablePath(query: HertzBeatLogTableQuery | HertzBeatLogAnalysisQuery, limit: number, source?: string) {
  const params = baseParams(query, true);
  set(params, 'source', source);
  params.set('pageIndex', '0');
  params.set('pageSize', String(limit));
  set(params, 'search', query.search);
  set(params, 'searchSyntax', query.searchSyntax);
  set(params, 'sort', query.sort);
  set(params, 'logSort', query.logSort ? JSON.stringify(query.logSort) : undefined);
  set(params, 'logNumericRange', query.logNumericRange ? JSON.stringify(query.logNumericRange) : undefined);
  set(params, 'severityText', query.severity);
  set(params, 'severityCategory', query.severityCategory);
  set(params, 'resourceFilter', query.resourceFilter);
  set(params, 'attributeFilter', query.attributeFilter);
  set(params, 'traceId', query.traceId);
  set(params, 'spanId', query.spanId);
  setBoolean(params, 'hideInternal', query.hideInternal);
  setBoolean(params, 'hideNoise', query.hideNoise);
  return `/api/logs/list?${params.toString()}`;
}

function buildTraceTablePath(
  query: HertzBeatTraceTableQuery | HertzBeatTraceSpansQuery | HertzBeatTraceGroupsQuery,
  limit: number,
  source?: string
) {
  const params = baseParams(query, true);
  set(params, 'source', source);
  setBoolean(params, 'endExclusive', query.endExclusive);
  params.set('pageIndex', '0');
  params.set('pageSize', String(limit));
  set(params, 'operationName', query.operationName);
  set(params, 'sort', 'sort' in query ? (query.sort ?? 'newest') : 'newest');
  set(params, 'resourceFilter', query.resourceFilter);
  set(params, 'attributeFilter', query.attributeFilter);
  setBoolean(params, 'errorOnly', query.errorOnly);
  setNumber(params, 'minDurationMs', query.minDurationMs);
  setNumber(params, 'maxDurationMs', query.maxDurationMs);
  set(params, 'spanScope', query.spanScope);
  setBoolean(params, 'hideInternal', query.hideInternal);
  return `/api/traces/list?${params.toString()}`;
}

function buildTraceGanttPath(query: HertzBeatTraceGanttQuery, source?: string) {
  const params = new URLSearchParams({
    start: String(query.timeWindow.from),
    end: String(query.timeWindow.to)
  });
  set(params, 'spanId', query.spanId);
  set(params, 'source', source);
  return `/api/traces/${encodeURIComponent(query.traceId)}?${params.toString()}`;
}

function baseParams(query: HertzBeatQuery, includeEntityType: boolean) {
  const params = new URLSearchParams();
  set(params, 'entityId', query.context?.entityId);
  if (includeEntityType) set(params, 'entityType', query.context?.entityType);
  params.set('start', String(query.timeWindow.from));
  params.set('end', String(query.timeWindow.to));
  set(params, 'serviceName', query.context?.serviceName);
  set(params, 'serviceNamespace', query.context?.serviceNamespace);
  set(params, 'environment', query.context?.environment);
  set(params, 'collectorId', query.context?.collectorId);
  set(params, 'instance', query.context?.instance);
  set(params, 'endpoint', query.context?.endpoint);
  return params;
}

function set(params: URLSearchParams, key: string, value: string | undefined) {
  if (value) params.set(key, value);
}

function setNumber(params: URLSearchParams, key: string, value: number | undefined) {
  if (value != null) params.set(key, String(value));
}

function setBoolean(params: URLSearchParams, key: string, value: boolean | undefined) {
  if (value) params.set(key, 'true');
}

function mapFailure(error: unknown): HertzBeatQueryOutcome<never> {
  if (error instanceof HertzBeatResponseContractError) return failure('contract_error');
  if (error instanceof HertzBeatResponseStateError) return failure(error.kind);
  if (error instanceof ApiMessageError) {
    if (error.status === 401 || error.status === 403) return failure('permission');
    if (error.status === 400 || error.status === 422 || error.code === 3) return failure('invalid_request');
    if (error.status === 429) return failure('overloaded');
  }
  return failure('unavailable');
}

function failure(kind: HertzBeatQueryFailure['kind']): HertzBeatQueryOutcome<never> {
  const errors: Record<HertzBeatQueryFailure['kind'], HertzBeatQueryFailure> = {
    invalid_request: {
      kind: 'invalid_request',
      messageKey: 'perses.query.invalid',
      retryable: false
    },
    permission: {
      kind: 'permission',
      messageKey: 'perses.query.permission',
      retryable: false
    },
    overloaded: {
      kind: 'overloaded',
      messageKey: 'perses.query.overloaded',
      retryable: true
    },
    unavailable: {
      kind: 'unavailable',
      messageKey: 'perses.query.unavailable',
      retryable: true
    },
    contract_error: {
      kind: 'contract_error',
      messageKey: 'perses.query.contract',
      retryable: false
    }
  };
  return { state: 'error', error: errors[kind] };
}

function analyticsOutcome<T extends { state: string; coverage: { truncated: boolean | null } | null }>(data: T) {
  return data.state === 'ready'
    ? { state: 'ready' as const, data, truncated: data.coverage?.truncated ?? ('unknown' as const) }
    : failure('unavailable');
}
