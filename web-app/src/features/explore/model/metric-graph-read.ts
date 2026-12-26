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

import {
  metricOutputStep,
  metricTemporalControl,
  parseMetricAggregation,
  type MetricQueryRow,
  type MetricSeries,
  type MetricSourceResult
} from '@/platform/perses';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricRateFunction } from '@/shared/query-context/metric-series-function';
import type { MetricExploreQuery } from './explore-query';
import type { IncidentRead } from './explore-signal-contract';

export type GraphWindowRead = {
  input: Record<string, string>;
  offsetSeconds: number;
  sourceUnit?: string | undefined;
  scale: number;
  alternateProvider?: string;
  countRatioDenominator?: { query: string; filter?: string };
  factor?: number;
  change?: Exclude<MetricRateFunction, 'throughput'> | 'abs_diff';
};

export function scalarRead(
  series: MetricSeries[],
  params: Record<string, string>,
  offsetSeconds: number
): GraphWindowRead | undefined {
  if (!series.length || series.some(s => s.histograms || s.unit !== series[0]?.unit)) return undefined;
  // Version 1 window reads always evaluate the named metric's native telemetry.
  if (params.referenceJoin || (params.semantic_mode !== undefined && params.semantic_mode !== 'native'))
    return undefined;
  const input = Object.fromEntries(
    Object.entries(params).filter(([key]) => !['start', 'end', 'source', 'semantic_mode'].includes(key))
  );
  return { input, offsetSeconds, sourceUnit: series[0]?.unit, scale: 1 };
}

export type GraphReadScope = { query: MetricExploreQuery; reads: IncidentRead[] | undefined; window: ExactTimeWindow };

export function executedGraphRead(
  source: MetricSourceResult,
  scope: GraphReadScope,
  offset: number,
  expected?: Record<string, string | undefined>
) {
  const p = source.provenance;
  const candidates = scope.reads?.filter(
    r =>
      r.datasource === p?.datasource &&
      r.queryMode === p.queryMode &&
      r.query === p.query &&
      (!expected || matchesParameters(r.params, expected)) &&
      inReadWindow(r.params, scope, offset)
  );
  return candidates?.length === 1 ? candidates[0] : undefined;
}

function inReadWindow(params: Record<string, string>, { query, window }: GraphReadScope, offset: number) {
  return (
    (params.source === 'self') === (query.source === 'self') &&
    Number(params.start) === window.from - offset * 1000 &&
    Number(params.end) === window.to - offset * 1000
  );
}

export function modifiedFormulaRead(
  row: MetricQueryRow,
  mode: string,
  control: string | undefined,
  scope: GraphReadScope,
  offset: number
) {
  const expected = appliedRowParameters(row, control);
  if (!expected || !control) return undefined;
  // Use the captured request, including its applied scope. Distinct formula reads can share a metric and window.
  const candidates = scope.reads?.filter(
    read =>
      read.queryMode === mode &&
      matchesNativeControl(read, row, control) &&
      matchesParameters(read.params, expected) &&
      matchesGraphScope(read.params, scope.query) &&
      inReadWindow(read.params, scope, offset)
  );
  if (candidates?.length !== 1) return undefined;
  return candidates[0];
}

function matchesParameters(params: Record<string, string>, expected: Record<string, string | undefined>) {
  return Object.entries(expected).every(([key, value]) => params[key] === (value || undefined));
}

export function appliedRowParameters(row: MetricQueryRow, control: string | undefined) {
  const aggregation = parseMetricAggregation(row.aggregation);
  if (!row.metric.trim() || !aggregation.valid) return undefined;
  return {
    query: row.metric,
    semantic_mode: row.semantic_mode,
    referenceJoin: row.referenceJoin && JSON.stringify(row.referenceJoin),
    temporalAggregation: control,
    step: metricOutputStep(row)?.toString().trim(),
    groupBy: row.groupBy,
    filter: row.metricFilter,
    aggregation: aggregation.value
  };
}

function matchesNativeControl(read: IncidentRead, row: MetricQueryRow, control: string) {
  if (read.queryMode === 'observations') return matchesSqlSummary(read, row, control);
  if (read.queryMode === 'outliers' || read.queryMode === 'rank')
    return read.datasource === 'greptime-sql'
      ? matchesSqlSummary(read, row, metricTemporalControl(row) ?? 'raw')
      : Boolean(read.query.trim());
  return read.query === control;
}

function matchesSqlSummary(read: IncidentRead, row: MetricQueryRow, temporal: string) {
  try {
    const summary: unknown = JSON.parse(read.query);
    if (typeof summary !== 'object' || summary === null) return false;
    const expected = {
      aggregation: row.aggregation?.trim().toLowerCase() || 'sum',
      groupBy: row.groupBy?.trim() ? row.groupBy : undefined,
      temporalAggregation: temporal
    };
    return (
      matchesSqlMetric(read, row.metric.trim(), Reflect.get(summary, 'query')) &&
      Object.entries(expected).every(([key, value]) => Reflect.get(summary, key) === value)
    );
  } catch {
    return false;
  }
}

function matchesSqlMetric(read: IncidentRead, name: string, reported: unknown) {
  if (read.queryMode !== 'observations' || !name.includes('.')) return reported === name.replace(/_+/gu, '_');
  // The source can aggregate to a count while retaining the physical table's original unit suffix.
  const stem = name.replaceAll('.', '_').replace(/_+/gu, '_');
  if (reported !== stem && reported !== stem + '_ratio' && reported !== stem + '_percent') return false;
  return (
    read.frames.length > 0 &&
    read.frames.every(({ schema }) => {
      const value = schema?.fields?.[1];
      return value?.type === 'number' && value.name === reported && Boolean(schema?.meta?.metricStreamId);
    })
  );
}

export function matchesGraphScope(params: Record<string, string>, query: MetricExploreQuery) {
  const keys = [
    'serviceName',
    'serviceNamespace',
    'environment',
    'entityId',
    'collectorId',
    'instance',
    'endpoint',
    'operationName'
  ] as const;
  return keys.every(key => params[key] === (query[key] || undefined));
}
