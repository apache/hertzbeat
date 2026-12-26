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
  metricDisplayScale,
  metricTemporalControl,
  type MetricQueryRow,
  type MetricSeries,
  type MetricSourceResult,
  type MetricView
} from '@/platform/perses';
import { automaticWeightedPrefix } from '@/shared/query-context/metric-type-modifier';
import type { IncidentRead } from './explore-signal-contract';
import {
  appliedRowParameters,
  executedGraphRead,
  matchesGraphScope,
  type GraphReadScope,
  type GraphWindowRead
} from './metric-graph-read';

import { shiftMetricAlertSource } from './metric-alert-formula';

const percentiles = ['p50', 'p75', 'p90', 'p95', 'p99'] as const;
export type WindowPercentile = (typeof percentiles)[number];
export type GraphDistribution = { read: GraphWindowRead; unit: string | undefined; choices: WindowPercentile[] };

export function measuredHistogramCounts(series: MetricSeries[]) {
  return series.length > 0 && series.every(s => s.unit === 'count' && s.histograms?.length);
}

export function scalarExpression(
  { state, series, provenance }: MetricSourceResult,
  self: boolean,
  shiftSeconds: number
) {
  if (state !== 'ready' || !provenance?.datasource || provenance.queryMode !== 'promql' || !provenance.query) return;
  if (self && provenance.datasource !== 'Greptime-promql') return;
  const expression = shiftMetricAlertSource(provenance.query, shiftSeconds);
  if (!series.some(s => s.histograms)) return expression;
  if (expression && provenance.datasource === 'Greptime-promql' && measuredHistogramCounts(series))
    return `histogram_count(${expression})`;
}

export const maximumDistributionWindowMinutes = 730 * 60;

export function validDistributionWindow(seconds: number) {
  return Number.isInteger(seconds) && seconds >= 60 && seconds <= maximumDistributionWindowMinutes * 60;
}

export function isWindowPercentile(value: string): value is WindowPercentile {
  return percentiles.some(p => p === value);
}

function sourceParameters(params: Record<string, string>) {
  const temporal = params.temporalAggregation ?? 'raw';
  if (
    params.source ||
    (params.semantic_mode && params.semantic_mode !== 'native') ||
    params.referenceJoin ||
    params.limit ||
    (temporal !== 'raw' && temporal !== automaticWeightedPrefix + 'raw') ||
    !params.query
  )
    return undefined;
  return Object.fromEntries(
    Object.entries(params).filter(([key]) => !['start', 'end', 'semantic_mode', 'source'].includes(key))
  );
}

function distributionMetadata(frames: IncidentRead['frames']) {
  const meta = frames[0]?.schema?.meta;
  if (!meta?.distributionMetric || !meta.windowPercentiles) return undefined;
  const matches = frames.every(({ schema }) => {
    const current = schema?.meta;
    return (
      current &&
      current.distributionMetric === meta.distributionMetric &&
      current.windowPercentiles === meta.windowPercentiles &&
      current.distributionUnit === meta.distributionUnit
    );
  });
  const choices = percentiles.filter(p => meta.windowPercentiles?.split(',').includes(p));
  return matches && choices.length
    ? { metric: meta.distributionMetric, unit: meta.distributionUnit, choices }
    : undefined;
}

function capturedDistribution(
  source: MetricSourceResult,
  scope: GraphReadScope,
  offsetSeconds: number,
  row?: MetricQueryRow
) {
  if (
    scope.query.source === 'self' ||
    source.state !== 'ready' ||
    source.provenance?.datasource !== 'Greptime-promql' ||
    source.provenance.queryMode !== 'promql' ||
    !source.series.length
  )
    return undefined;
  const expected = row && appliedRowParameters(row, metricTemporalControl(row));
  if (row && !expected) return undefined;
  return executedGraphRead(source, scope, offsetSeconds, expected);
}

export function graphDistribution(
  source: MetricSourceResult,
  scope: GraphReadScope,
  offsetSeconds: number,
  row?: MetricQueryRow
): GraphDistribution | undefined {
  const capture = capturedDistribution(source, scope, offsetSeconds, row);
  if (!capture || !matchesGraphScope(capture.params, scope.query)) return undefined;
  const meta = distributionMetadata(capture.frames);
  const input = sourceParameters(capture.params);
  if (!input || !meta) return undefined;
  return {
    choices: meta.choices,
    unit: meta.unit,
    read: {
      input: { ...input, query: meta.metric, temporalAggregation: 'distribution_window' },
      scale: 1,
      sourceUnit: meta.unit,
      offsetSeconds
    }
  };
}

export function appliedDistributionPercentile(distribution?: GraphDistribution) {
  return distribution?.choices.find(value => distribution.read.input.aggregation === 'histogram_' + value);
}

export function displayedDistribution(
  distribution: GraphDistribution | undefined,
  target: NonNullable<MetricView['chart']>['displayUnit']
) {
  if (!distribution || !target || target === 'auto' || target === 'source') return distribution;
  const scale = metricDisplayScale([distribution.unit], target);
  return scale === undefined ? undefined : { ...distribution, unit: target, read: { ...distribution.read, scale } };
}
