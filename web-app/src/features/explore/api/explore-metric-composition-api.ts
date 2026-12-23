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

import { appliedReferenceTable, matchesMetricReference } from '@/shared/query-context/metric-reference-join';
import { shiftSampleOrigins } from '@/shared/metric-sample-origin';
import { matchesMetricTelemetry } from '@/shared/query-context/metric-telemetry-source';
import { selectionFields, type MetricWindowSelection } from '@/shared/query-context/metric-outlier-function';
import { completeRankFrames } from '@/shared/query-context/metric-rank-function';
import { ApiMessageError } from '@/core/http/api-message';
import { shiftHistogramSamples } from '@/platform/perses';
import type { HertzBeatQueryFailure } from '@/platform/perses';
import { classifyExploreSignalError } from './explore-signal-api-model';
import type { ExactTimeWindow } from '@/shared/query-context';
import { ExploreSignalContractError, type MetricConsole } from '../model/explore-signal-contract';
import type { MetricExploreQuery } from '../model/explore-query';
import {
  metricOutputStep,
  observationControl,
  metricPlanFromQuery,
  metricTemporalControl,
  shiftedMetricWindow,
  validateMetricPlan,
  type MetricQueryRow
} from '@/platform/perses';
import { metricResultState, metricSeries } from '../model/explore-signal-model';
import { executeMetricComposition } from '@/platform/perses';
import type { MetricSourceResult } from '@/platform/perses';

type Loader = (query: MetricExploreQuery, signal?: AbortSignal) => Promise<MetricConsole>;
export async function loadMetricComposition(
  query: MetricExploreQuery,
  window: ExactTimeWindow,
  loader: Loader,
  signal?: AbortSignal
): Promise<MetricConsole> {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  const plan = readQueryPlan(query);
  if (!plan || validateMetricPlan(plan).length) {
    throw new ApiMessageError('observability_query_context_invalid', { status: 400 });
  }
  const composition = await executeMetricComposition(
    plan,
    (row, observations, selection, earlier) =>
      loadSource(query, row, earlier ?? window, loader, signal, observations, selection, Boolean(earlier)),
    signal,
    window
  );
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  return {
    context: null,
    query:
      [
        ...composition.sources.flatMap(source =>
          source.provenance?.query ? [`${source.refId.toUpperCase()}: ${source.provenance.query}`] : []
        ),
        ...composition.formulas
          .filter(formula => formula.state !== 'unavailable')
          .map(formula => `${formula.id.toUpperCase()} = ${formula.expression}`)
      ].join('\n') || null,
    datasource: null,
    queryMode: 'composition',
    results: null,
    stats: null,
    emptyStateReason: null,
    errorMessage: null,
    composition
  };
}

// Decode the submitted input separately so that malformed server evidence still reports a contract error.
function readQueryPlan(query: MetricExploreQuery) {
  try {
    return metricPlanFromQuery(query);
  } catch {
    return undefined;
  }
}

async function loadSource(
  query: MetricExploreQuery,
  row: MetricQueryRow,
  window: ExactTimeWindow,
  loader: Loader,
  signal?: AbortSignal,
  observations?: boolean,
  selection?: MetricWindowSelection,
  historical = false
): Promise<MetricSourceResult> {
  try {
    const shiftedWindow = shiftedMetricWindow(window, row.timeShiftSeconds);
    if (!shiftedWindow) throw new ApiMessageError('observability_query_context_invalid', { status: 400 });
    const evidence = await loader(
      {
        ...query,
        seriesRank: undefined,
        seriesOutliers: undefined,
        ...selectionFields(selection),
        metricPlan: undefined,
        metricView: undefined,
        windowMode: undefined,
        start: shiftedWindow.from,
        end: shiftedWindow.to,
        query: row.metric,
        semantic_mode: row.semantic_mode,
        referenceJoin: row.referenceJoin,
        metricFilter: row.metricFilter,
        aggregation: row.aggregation,
        groupBy: row.groupBy,
        temporalAggregation: observations
          ? observationControl(row)
          : metricTemporalControl(selection ? { ...row, autoWeight: false } : row),
        step: metricOutputStep(row)?.toString()
      },
      signal
    );
    if (!matchesMetricTelemetry(row.semantic_mode, row.metric, evidence)) throw new ExploreSignalContractError();
    requireSourceWindow(
      evidence,
      shiftedWindow,
      Boolean(historical || selection || row.interpolation || row.typeModifier)
    );
    return projectSource(evidence, row);
  } catch (error) {
    return failedSource(row.refId, error);
  }
}

function projectSource(evidence: MetricConsole, row: MetricQueryRow): MetricSourceResult {
  const state = metricResultState(evidence);
  if (
    (state.kind === 'ready' || state.kind === 'empty') &&
    !matchesMetricReference(row.referenceJoin, evidence.context)
  )
    throw new ExploreSignalContractError();
  const offsetMs = (row.timeShiftSeconds ?? 0) * 1000;
  const observed =
    state.kind === 'ready'
      ? state.series
      : state.kind === 'empty'
        ? metricSeries(evidence).filter(item => item.points.length)
        : [];
  const series = observed.map(item => ({
    ...item,
    sampleOrigins: shiftSampleOrigins(item.sampleOrigins, offsetMs),
    bucketEdges: item.bucketEdges?.map(edge => edge + offsetMs),
    histograms: shiftHistogramSamples(item.histograms, offsetMs),
    refId: row.refId,
    key: `${row.refId}:${item.key}`,
    name: row.timeShiftSeconds ? `${item.name} [-${row.timeShiftSeconds}s]` : item.name,
    points: offsetMs ? item.points.map(point => [Number(point[0]) + offsetMs, ...point.slice(1)]) : item.points
  }));
  return {
    refId: row.refId,
    state: state.kind,
    series,
    provenance: {
      datasource: evidence.datasource,
      referenceTable: appliedReferenceTable(evidence.context),
      queryMode: evidence.queryMode,
      query: evidence.query,
      ...(evidence.queryMode === 'semantic' &&
        evidence.context?.equivalentMetrics && {
          equivalentMetrics: evidence.context.equivalentMetrics
        })
    }
  } satisfies MetricSourceResult;
}

function requireSourceWindow(evidence: MetricConsole, window: ExactTimeWindow, complete: boolean) {
  if (evidence.context && (evidence.context.start !== window.from || evidence.context.end !== window.to))
    throw new ExploreSignalContractError();
  if (complete && (!evidence.context || !completeRankFrames(evidence.stats, evidence.results?.frames)))
    throw new ExploreSignalContractError();
}
function failedSource(refId: string, error: unknown): MetricSourceResult {
  const failure = metricSourceFailure(error);
  return {
    refId,
    state:
      failure.kind === 'contract_error'
        ? 'contract_error'
        : failure.kind === 'invalid_request'
          ? 'invalid_query'
          : 'error',
    failure,
    series: []
  } satisfies MetricSourceResult;
}

function metricSourceFailure(error: unknown): HertzBeatQueryFailure {
  const reason = classifyExploreSignalError(error);
  if (reason === 'permission') return { kind: 'permission', messageKey: 'perses.query.permission', retryable: false };
  if (error instanceof ApiMessageError && error.status === 429)
    return { kind: 'overloaded', messageKey: 'perses.query.overloaded', retryable: true };
  if (reason === 'contract_error')
    return { kind: 'contract_error', messageKey: 'perses.query.contract', retryable: false };
  if (reason === 'invalid_query')
    return { kind: 'invalid_request', messageKey: 'perses.query.invalid', retryable: false };
  return { kind: 'unavailable', messageKey: 'perses.query.unavailable', retryable: true };
}
