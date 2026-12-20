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

import { captureMetricRead, uniqueIncidentReads } from './incident-graph-replay';
import type { IncidentRead } from '../model/metric-incident';
import { loadTraceOperationList } from './explore-trace-operation-api';
import { logStatisticEvidence } from './log-statistic-evidence';
import { loadMetricComposition } from './explore-metric-composition-api';
import { apiMessageGet } from '@/core/http/api-message';
import type { LogExploreQuery, MetricExploreQuery, TraceExploreQuery } from '../model/explore-query';
import { ExploreSignalContractError } from '../model/explore-signal-contract';
import { METRIC_INVENTORY_LIMIT, type QueryActivity } from '../model/explore-metric-inventory';
import { parseLogOverview, parseLogPage, parseLogTrend } from './explore-log-schema';
import { parseMetricConsole, parseMetricInventory } from './explore-metric-schema';
import { parseTracePage } from './explore-trace-schema';
import {
  buildSignalApiPath,
  buildLogStatsApiPath,
  resolveSignalWindow,
  requireQueryableScope,
  sharedSignalParams,
  setValue
} from './explore-signal-paths';
export { buildSignalApiPath, buildLogStreamPath, buildTraceStructureAnalysisPath } from './explore-signal-paths';
export { openLogStream } from './explore-log-stream';
export { classifyExploreSignalError } from './explore-signal-api-model';

export async function loadMetricSignal(query: MetricExploreQuery, signal?: AbortSignal) {
  if (!query.metricPlan && !query.query?.trim()) return { kind: 'selection_required' } as const;
  const reads: IncidentRead[] = [];
  const load = async (source: MetricExploreQuery) => {
    const path = buildSignalApiPath(source);
    const data = await loadScalarMetric(path, signal);
    const read = captureMetricRead(path, data);
    if (read) reads.push(read);
    return data;
  };
  const window = resolveSignalWindow(query, Date.now());
  const data = query.metricPlan
    ? await loadMetricComposition(query, { from: window.start, to: window.end }, load, signal)
    : await load(query);
  return { ...data, incidentReads: uniqueIncidentReads(reads) };
}

export async function loadLogSignal(query: LogExploreQuery, signal?: AbortSignal) {
  const pageIndex = query.pageIndex ?? 0;
  return parseLogPage(
    await apiMessageGet(buildSignalApiPath(query), { ...requestSignal(signal), preserveErrorEnvelope: true }),
    pageIndex,
    20
  );
}

export async function loadLogHistoryEvidence(query: LogExploreQuery, signal?: AbortSignal) {
  const observedAt = Date.now();
  const page = parseLogPage(
    await apiMessageGet(buildSignalApiPath(query, observedAt), {
      ...requestSignal(signal),
      preserveErrorEnvelope: true
    }),
    query.pageIndex ?? 0,
    20
  );
  const statistics = await loadLogStatistics(query, signal, observedAt);
  return { page, ...statistics };
}

export async function loadLogStatistics(query: LogExploreQuery, signal?: AbortSignal, observedAt = Date.now()) {
  const requestWindow = resolveSignalWindow(query, observedAt);
  const [overview, trend] = await Promise.allSettled([
    apiMessageGet(buildLogStatsApiPath(query, 'overview', observedAt), {
      ...requestSignal(signal),
      preserveErrorEnvelope: true
    }).then(parseLogOverview),
    apiMessageGet(buildLogStatsApiPath(query, 'trend', observedAt), {
      ...requestSignal(signal),
      preserveErrorEnvelope: true
    })
      .then(parseLogTrend)
      .then(trend => requireTrendWindow(trend, requestWindow))
  ]);
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  return {
    overview: logStatisticEvidence(overview),
    trend: logStatisticEvidence(trend)
  };
}

export async function loadTraceSignal(query: TraceExploreQuery, signal?: AbortSignal) {
  if (query.traceOperation !== undefined) {
    const window = resolveSignalWindow(query, Date.now());
    return loadTraceOperationList(query, { from: window.start, to: window.end }, signal);
  }
  const pageIndex = query.pageIndex ?? 0;
  return parseTracePage(
    await apiMessageGet(buildSignalApiPath(query), requestSignal(signal)),
    pageIndex,
    20,
    query.sort ?? 'newest'
  );
}

function requireTrendWindow<T extends { start: number; end: number }>(
  trend: T,
  requestWindow: { start: number; end: number }
) {
  if (trend.start !== requestWindow.start || trend.end !== requestWindow.end) {
    throw new ExploreSignalContractError('Log trend does not match request window');
  }
  return trend;
}

export async function loadMetricInventory(
  query: MetricExploreQuery,
  search: string,
  signal?: AbortSignal,
  options?: {
    activity?: QueryActivity | undefined;
    runtimeOnly?: boolean;
    after?: string;
    workspaceId?: string | null | undefined;
    window?: { from: number; to: number };
  }
) {
  requireQueryableScope(query);
  const params = sharedSignalParams(query, Date.now());
  params.set('limit', String(METRIC_INVENTORY_LIMIT));
  setValue(params, 'search', search.trim());
  setValue(params, 'workspaceId', options?.workspaceId ?? undefined);
  const activity = options?.activity;
  setValue(params, 'activity', activity);
  if (options?.runtimeOnly) params.set('runtimeOnly', 'true');
  if (options?.after) params.set('after', options.after);
  if (options?.window) {
    params.set('start', String(options.window.from));
    params.set('end', String(options.window.to));
  }
  const inventory = parseMetricInventory(
    await apiMessageGet(`/api/ingestion/otlp/metrics/inventory?${params.toString()}`, requestSignal(signal))
  );
  if (activity && !inventory.activityState) throw new ExploreSignalContractError();
  return inventory;
}

function requestSignal(signal?: AbortSignal) {
  return { signal: signal ?? null };
}

async function loadScalarMetric(path: string, signal?: AbortSignal) {
  return parseMetricConsole(await apiMessageGet(path, { ...requestSignal(signal), preserveErrorEnvelope: true }));
}
