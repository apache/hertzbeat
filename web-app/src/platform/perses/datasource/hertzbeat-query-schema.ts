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

import type { AnomalyBand } from '@/shared/query-context/metric-anomaly-function';
import {
  appliedReferenceTable,
  matchesMetricReference,
  metricReferenceContext,
  type MetricReferenceJoin
} from '@/shared/query-context/metric-reference-join';
import { z } from 'zod';
import {
  matchesMetricTelemetry,
  metricTelemetryContext,
  type MetricTelemetryMode
} from '@/shared/query-context/metric-telemetry-source';
import { readSampleOrigins, type SampleOrigins } from '@/shared/metric-sample-origin';
import {
  metricPopulationGroupLimit,
  selectionLimit,
  selectionMode,
  type MetricWindowSelection
} from '@/shared/query-context/metric-outlier-function';
import { completeRankFrames } from '@/shared/query-context/metric-rank-function';
import { metricBucketEdges, scalarMetricSamples } from '@/shared/metric-scalar-samples';
import { metricNumber } from '../metrics/metric-series';
import { histogramSamples, type HistogramSamples } from '../metrics/native-histogram';

import { traceEvidenceSchema } from '@/shared/trace-evidence';

import type { ExactTimeWindow } from '@/shared/query-context';

import { HertzBeatResponseContractError, HertzBeatResponseStateError } from './hertzbeat-response-errors';
export { HertzBeatResponseContractError, HertzBeatResponseStateError } from './hertzbeat-response-errors';
export { parseTraceGantt, type HertzBeatTraceDetail } from './hertzbeat-trace-detail-schema';

import { HERTZBEAT_QUERY_LIMITS, type HertzBeatTraceQueryCoverage } from './hertzbeat-query-contract';

const nullableText = z.string().nullable();
const safeInteger = z.number().int().safe();
const nonNegativeInteger = safeInteger.nonnegative();
const nullableNonNegativeInteger = nonNegativeInteger.nullable();
const javaLong = z
  .number()
  .finite()
  .refine(Number.isInteger)
  .refine(value => value >= 0);
const nullableJavaLong = javaLong.nullable();
const nullablePositiveLongDecimal = z
  .string()
  .regex(/^[1-9]\d{0,18}$/u)
  .refine(value => value.length < 19 || value <= '9223372036854775807')
  .nullable();
const nullableLogRecordUid = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u)
  .nullable();
const stringMap = z.record(z.string(), z.string());
const nullableStringMap = stringMap.nullable();

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
const jsonValue: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.null(), z.boolean(), z.number().finite(), z.string(), z.array(jsonValue), z.record(z.string(), jsonValue)])
);
const nullableJsonMap = z.record(z.string(), jsonValue).nullable();

const metricField = z.object({
  name: nullableText,
  type: z.enum(['number', 'string', 'time', 'bool', 'histogram']).nullable(),
  unit: nullableText
});
const metricFrame = z.object({
  schema: z
    .object({ fields: z.array(metricField).nullable(), labels: nullableStringMap, meta: nullableStringMap })
    .nullable(),
  data: z.array(z.array(jsonValue)).max(HERTZBEAT_QUERY_LIMITS.metricPointsPerSeries).nullable()
});
const metricConsole = z.object({
  context: z
    .object({
      ...metricTelemetryContext,
      ...metricReferenceContext,
      entityId: nullableJavaLong,
      entityType: nullableText,
      entityName: nullableText,
      serviceName: nullableText,
      serviceNamespace: nullableText,
      environment: nullableText,
      collectorId: nullableText,
      instance: nullableText,
      endpoint: nullableText,
      operationName: nullableText,
      start: nullableNonNegativeInteger,
      end: nullableNonNegativeInteger
    })
    .nullable(),
  query: nullableText,
  datasource: nullableText,
  queryMode: nullableText,
  results: z
    .object({
      refId: nullableText,
      status: safeInteger.nullable(),
      msg: nullableText,
      frames: z.array(metricFrame).max(metricPopulationGroupLimit).nullable()
    })
    .nullable(),
  stats: z
    .object({
      totalSeries: nonNegativeInteger,
      nonEmptySeries: nonNegativeInteger,
      latestObservedAt: nullableNonNegativeInteger
    })
    .refine(stats => stats.nonEmptySeries <= stats.totalSeries)
    .nullable(),
  emptyStateReason: nullableText,
  errorMessage: nullableText
});

const instrumentationScope = z.object({
  name: nullableText,
  version: nullableText,
  attributes: nullableJsonMap,
  droppedAttributesCount: nullableNonNegativeInteger
});
const logRowSchema = z.object({
  eventName: nullableText.optional(),
  logRecordUid: nullableLogRecordUid,
  timeUnixNano: nullablePositiveLongDecimal,
  observedTimeUnixNano: nullablePositiveLongDecimal,
  severityNumber: nullableNonNegativeInteger,
  severityText: nullableText,
  body: jsonValue,
  attributes: nullableJsonMap,
  droppedAttributesCount: nullableNonNegativeInteger,
  traceId: nullableText,
  spanId: nullableText,
  traceFlags: nullableNonNegativeInteger,
  resource: nullableJsonMap,
  resourceSchemaUrl: nullableText,
  instrumentationScope: instrumentationScope.nullable(),
  scopeSchemaUrl: nullableText
});

const traceRowSchema = traceEvidenceSchema;
type HertzBeatMetricSeries = {
  anomalyBand?: AnomalyBand;
  forecastBand?: import('@/shared/query-context/metric-forecast-function').ForecastBand;
  sampleOrigins?: SampleOrigins | undefined;
  streamId?: string | undefined;
  bucketEdges?: number[] | undefined;
  allowsGaps?: boolean;
  histograms?: HistogramSamples | undefined;
  histogramUnit?: string | undefined;
  collectionIntervalMs?: number;
  displayName?: string;
  key: string;
  name: string;
  unit?: string | undefined;
  labels: Record<string, string>;
  points: Array<{ timestamp: number; value: number | null }>;
};
export type HertzBeatMetricData = {
  timeWindow: ExactTimeWindow;
  source: string | null;
  series: HertzBeatMetricSeries[];
  referenceTable?: { name: string; revision: string } | undefined;
  provenance?:
    | { queryMode: 'rollup' | 'observations' | 'rank' | 'outliers' | 'interpolation' }
    | { queryMode: 'type-modifier' | 'weighted'; query: string }
    | { queryMode: 'semantic'; query: string; equivalentMetrics: string[] };
  sampleRanges?: Array<{ id: number; name: string; count: number; range: ExactTimeWindow | null }>;
};
export type HertzBeatLogRow = z.infer<typeof logRowSchema>;
export type HertzBeatTraceRow = z.infer<typeof traceRowSchema>;
export type HertzBeatTableData<T> = { rows: T[]; total: number };

function requireMetricSource(
  console: z.infer<typeof metricConsole>,
  metric?: {
    name: string;
    semantic_mode?: MetricTelemetryMode | undefined;
    referenceJoin?: MetricReferenceJoin | undefined;
  }
) {
  if (metric && !matchesMetricTelemetry(metric.semantic_mode, metric.name, console))
    throw new HertzBeatResponseContractError();
  requireMetricReadyState(console);
  if (!matchesMetricReference(metric?.referenceJoin, console.context)) throw new HertzBeatResponseContractError();
}

export function parseMetricResponse(
  value: unknown,
  window: ExactTimeWindow,
  selection?: MetricWindowSelection,
  metric?: {
    name: string;
    semantic_mode?: MetricTelemetryMode | undefined;
    referenceJoin?: MetricReferenceJoin | undefined;
  }
): HertzBeatMetricData | undefined {
  const parsed = metricConsole.safeParse(value);
  if (!parsed.success) throw new HertzBeatResponseContractError();
  const console = parsed.data;
  requireMetricSource(console, metric);
  if (console.context?.start !== window.from || console.context.end !== window.to) {
    throw new HertzBeatResponseContractError();
  }
  const frames = requireMetricFrames(console);
  requireSeriesLimit(console, frames, selection);
  const series = frames.map((frame, index) => metricSeries(frame, index, console.datasource));
  const provenance = metricProvenance(console, selection);
  if (
    (!provenance || provenance.queryMode === 'observations' || provenance.queryMode === 'rollup') &&
    !series.some(item => item.points.length > 0)
  )
    return undefined;
  return {
    timeWindow: window,
    source: console.datasource,
    series,
    referenceTable: appliedReferenceTable(console.context),
    ...(provenance && { provenance })
  };
}

function metricProvenance(
  console: z.infer<typeof metricConsole>,
  selection?: MetricWindowSelection
): HertzBeatMetricData['provenance'] {
  if (selection) return { queryMode: selectionMode(selection) };
  if (console.queryMode === 'semantic' && console.query && console.context?.equivalentMetrics?.length)
    return { queryMode: 'semantic', query: console.query, equivalentMetrics: console.context.equivalentMetrics };
  if ((console.queryMode === 'type-modifier' || console.queryMode === 'weighted') && console.query)
    return { queryMode: console.queryMode, query: console.query };
  return sampleProvenance(console.queryMode);
}

function sampleProvenance(queryMode: string | null): HertzBeatMetricData['provenance'] {
  if (queryMode === 'interpolation' || queryMode === 'observations' || queryMode === 'rollup') return { queryMode };
  return undefined;
}

function requireSeriesLimit(
  console: z.infer<typeof metricConsole>,
  frames: z.infer<typeof metricFrame>[],
  selection?: MetricWindowSelection
) {
  if (
    frames.length > (selection ? selectionLimit(selection) : HERTZBEAT_QUERY_LIMITS.metricSeries) ||
    frames.reduce((total, frame) => total + (frame.data?.length ?? 0), 0) >
      HERTZBEAT_QUERY_LIMITS.metricSeries * HERTZBEAT_QUERY_LIMITS.metricPointsPerSeries ||
    (selection && (console.queryMode !== selectionMode(selection) || !completeRankFrames(console.stats, frames)))
  )
    throw new HertzBeatResponseContractError();
}

function requireMetricReadyState(console: z.infer<typeof metricConsole>) {
  if (console.emptyStateReason === 'no_context' || console.emptyStateReason === 'unsupported_query') {
    throw new HertzBeatResponseStateError('invalid_request');
  }
  if (console.errorMessage != null || console.emptyStateReason === 'load_failed') {
    throw new HertzBeatResponseStateError('unavailable');
  }
}

function requireMetricFrames(console: z.infer<typeof metricConsole>) {
  if (!console.results || console.results.status !== 200 || !console.results.frames) {
    throw new HertzBeatResponseStateError('unavailable');
  }
  const frames = console.results.frames;
  const nonEmptyFrames = frames.filter(frame => (frame.data?.length ?? 0) > 0).length;
  if (
    !console.stats ||
    console.stats.totalSeries !== frames.length ||
    console.stats.nonEmptySeries !== nonEmptyFrames
  ) {
    throw new HertzBeatResponseContractError();
  }
  return frames;
}

export function parseLogTable(value: unknown, limit: number): HertzBeatTableData<HertzBeatLogRow> | undefined {
  const result = z
    .object({
      content: z.array(logRowSchema),
      totalElements: nonNegativeInteger,
      pageIndex: z.literal(0),
      pageSize: z.literal(limit)
    })
    .safeParse(value);
  if (
    !result.success ||
    (result.data.content.length === 0 && result.data.totalElements > 0) ||
    result.data.content.length > Math.min(limit, result.data.totalElements)
  ) {
    throw new HertzBeatResponseContractError();
  }
  return result.data.content.length > 0 ? { rows: result.data.content, total: result.data.totalElements } : undefined;
}

const traceQueryCoverageSchema = z.discriminatedUnion('coverage', [
  z
    .object({
      sort: z.literal('newest'),
      coverage: z.literal('window'),
      rowLimit: z.null(),
      truncated: z.literal(false)
    })
    .strict(),
  z
    .object({
      sort: z.literal('newest'),
      coverage: z.literal('bounded'),
      rowLimit: z.union([z.literal(1500), z.literal(5000)]),
      truncated: z.boolean().nullable()
    })
    .strict()
]);

export function parseTraceTable(
  value: unknown,
  limit: number
): HertzBeatTableData<HertzBeatTraceRow> & { query?: HertzBeatTraceQueryCoverage } {
  const result = z
    .object({
      content: z.array(traceRowSchema),
      totalElements: nonNegativeInteger,
      totalPages: nonNegativeInteger,
      number: z.literal(0),
      size: z.literal(limit),
      query: traceQueryCoverageSchema.nullish()
    })
    .safeParse(value);
  if (!result.success || result.data.totalPages !== Math.ceil(result.data.totalElements / limit)) {
    throw new HertzBeatResponseContractError();
  }
  if (
    (result.data.content.length === 0 && result.data.totalElements > 0) ||
    result.data.content.length > Math.min(limit, result.data.totalElements)
  ) {
    throw new HertzBeatResponseContractError();
  }
  return {
    rows: result.data.content,
    total: result.data.totalElements,
    ...(result.data.query ? { query: result.data.query } : {})
  };
}

function metricSeries(
  frame: z.infer<typeof metricFrame>,
  index: number,
  datasource: string | null
): HertzBeatMetricSeries {
  if (!frame.schema?.fields || !frame.schema.labels || !frame.data) throw new HertzBeatResponseContractError();
  const timeIndex = frame.schema.fields.findIndex(field => field.type === 'time');
  const valueIndex = frame.schema.fields.findIndex(field => field.type === 'number' || field.type === 'histogram');
  const valueField = frame.schema.fields[valueIndex];
  if (timeIndex < 0 || !valueField) throw new HertzBeatResponseContractError();
  const name = frame.schema.labels.__name__ ?? valueField.name ?? `series-${index + 1}`;
  const meta = frame.schema.meta ?? {};
  const identity = {
    key: `${name}-${index}`,
    name,
    labels: frame.schema.labels,
    sampleOrigins: readSampleOrigins(meta.interpolationOrigins, frame.data, timeIndex),
    streamId: meta.metricStreamId
  };
  if (valueField.type === 'histogram') {
    return { ...identity, ...decodeHistogramPoints(frame.data, timeIndex, valueIndex, valueField.unit) };
  }
  return {
    ...identity,
    ...(valueField.unit ? { unit: valueField.unit } : {}),
    ...decodeScalarPoints(frame.data, datasource, timeIndex, valueIndex, frame.schema.meta)
  };
}

function decodeHistogramPoints(rows: JsonValue[][], timeIndex: number, valueIndex: number, unit: string | null) {
  const histograms = histogramSamples(rows, timeIndex, valueIndex);
  if (!histograms) throw new HertzBeatResponseContractError();
  return {
    unit: 'count',
    histogramUnit: unit ?? undefined,
    histograms,
    points: histograms.map(({ timestamp, histogram }) => ({ timestamp, value: histogram.count }))
  };
}

function decodeScalarPoints(
  rows: JsonValue[][],
  datasource: string | null,
  timeIndex: number,
  valueIndex: number,
  meta: Record<string, string> | null
) {
  const samples = scalarMetricSamples(rows, datasource, 'number', valueIndex, meta?.rollupGapStarts, timeIndex);
  if (!samples) throw new HertzBeatResponseContractError();
  const points = samples.points.map(row => {
    const timestamp = metricNumber(row[timeIndex]);
    const value = samples.allowsGaps && row[valueIndex] === null ? null : metricNumber(row[valueIndex]);
    if (timestamp === undefined || !Number.isSafeInteger(timestamp) || timestamp <= 0 || value === undefined) {
      throw new HertzBeatResponseContractError();
    }
    return { timestamp, value };
  });
  const bucketEdges = metricBucketEdges(meta?.bucketEdges);
  return { points, ...(samples.allowsGaps && { allowsGaps: true }), ...(bucketEdges && { bucketEdges }) };
}
