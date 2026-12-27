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

import { shiftSampleOrigins } from '@/shared/metric-sample-origin';
import { selectionFields, type MetricWindowSelection } from '@/shared/query-context/metric-outlier-function';
import { shiftHistogramSamples } from '../metrics/native-histogram';
import { observationControl } from '../metrics/metric-rate-control';
import { executeMetricComposition } from '../metrics/metric-composition-executor';
import { parseMetricAggregation, parseMetricStep } from '../metrics/metric-fields';
import type { MetricSourceResult } from '../metrics/metric-composition';
import { shiftedMetricWindow } from '../metrics/metric-time-shift';
import { metricOutputStep, metricTemporalControl, type MetricQueryRow } from '../metrics/metric-plan';
import type {
  HertzBeatMetricCompositionQuery,
  HertzBeatMetricQuery,
  HertzBeatQueryOutcome
} from './hertzbeat-query-contract';
import type { HertzBeatMetricData } from './hertzbeat-query-schema';

export type MetricReadOutcome =
  HertzBeatQueryOutcome<HertzBeatMetricData> | { state: 'empty'; data: HertzBeatMetricData; truncated: false };
type ScalarLoader = (query: HertzBeatMetricQuery) => Promise<MetricReadOutcome>;
export async function queryMetricComposition(
  query: HertzBeatMetricCompositionQuery,
  load: ScalarLoader,
  signal?: AbortSignal
) {
  const failures = new Set<NonNullable<MetricSourceResult['failure']>['kind'] | undefined>();
  const data = await executeMetricComposition(
    query.plan,
    async (row, observations, selection, earlier) => {
      const source = await readMetricRow(
        earlier ? { ...query, timeWindow: earlier } : query,
        load,
        row,
        observations,
        selection
      );
      failures.add(source.failure?.kind);
      return source;
    },
    signal,
    query.timeWindow
  );
  const failure = data.sources[0]?.failure;
  if (failure && failures.size === 1) return { state: 'error' as const, error: failure };
  return { state: 'ready' as const, data, truncated: 'unknown' as const };
}

async function readMetricRow(
  query: HertzBeatMetricCompositionQuery,
  load: ScalarLoader,
  row: MetricQueryRow,
  observations?: boolean,
  selection?: MetricWindowSelection
) {
  const aggregation = parseMetricAggregation(row.aggregation);
  const step = parseMetricStep(metricOutputStep(row)?.toString());
  const shiftedWindow = shiftedMetricWindow(query.timeWindow, row.timeShiftSeconds);
  if (!shiftedWindow) {
    return metricSourceOutcome(row.refId, {
      state: 'error',
      error: { kind: 'invalid_request', messageKey: 'perses.query.invalid', retryable: false }
    });
  }
  const result = await load({
    signal: 'metrics',
    queryKind: 'time-series',
    timeWindow: shiftedWindow,
    context: query.context,
    limit: query.limit,
    metric: {
      name: row.metric.trim(),
      semantic_mode: row.semantic_mode,
      referenceJoin: row.referenceJoin,
      ...selectionFields(selection),
      metricFilter: row.metricFilter,
      groupBy: row.groupBy,
      aggregation: aggregation.valid ? aggregation.value : undefined,
      stepSeconds: step.valid && step.value ? Number(step.value) : undefined,
      temporalAggregation: observations
        ? observationControl(row)
        : metricTemporalControl(selection ? { ...row, autoWeight: false } : row),
      operationName: query.operationName
    }
  });
  return metricSourceOutcome(row.refId, result, row.timeShiftSeconds);
}

export function metricSourceOutcome(
  refId: string,
  result: MetricReadOutcome,
  timeShiftSeconds = 0
): MetricSourceResult {
  const series = 'data' in result ? result.data.series : [];
  return {
    refId,
    ...('data' in result && {
      provenance: {
        datasource: result.data.source,
        queryMode: null,
        referenceTable: result.data.referenceTable,
        ...result.data.provenance
      }
    }),
    ...(result.state === 'error' ? { failure: result.error } : {}),
    state:
      result.state === 'error'
        ? result.error.kind === 'contract_error'
          ? 'contract_error'
          : result.error.kind === 'invalid_request'
            ? 'invalid_query'
            : 'error'
        : result.state,
    series: series.map(item => ({
      ...item,
      sampleOrigins: shiftSampleOrigins(item.sampleOrigins, timeShiftSeconds * 1000),
      bucketEdges: item.bucketEdges?.map(edge => edge + timeShiftSeconds * 1000),
      histograms: shiftHistogramSamples(item.histograms, timeShiftSeconds * 1000),
      refId,
      key: `${refId}:${item.key}`,
      name: timeShiftSeconds ? `${item.name} [-${timeShiftSeconds}s]` : item.name,
      points: item.points.map(point => [point.timestamp + timeShiftSeconds * 1000, point.value])
    }))
  } satisfies MetricSourceResult;
}
