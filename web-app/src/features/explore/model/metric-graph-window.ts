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
  HERTZBEAT_QUERY_LIMITS,
  readRollupControl,
  metricTemporalControl,
  observationControl,
  type MetricComposition,
  type MetricSeries,
  type MetricQueryRow,
  type MetricSourceResult
} from '@/platform/perses';
import { interpolationTemporal } from '@/shared/query-context/metric-interpolation-function';
import { metricTypeTemporal } from '@/shared/query-context/metric-type-modifier';
import { isMetricRateFunction } from '@/shared/query-context/metric-series-function';
import type { QueryFormulaNode } from '@/shared/query-context/query-formula';
import { signedFormulaLiteral } from '@/shared/query-context/query-formula-literal';
import {
  selectionMode,
  selectionTimeControl,
  type MetricWindowSelection
} from '@/shared/query-context/metric-outlier-function';
import type { IncidentRead } from './explore-signal-contract';
import {
  executedGraphRead,
  matchesGraphScope,
  modifiedFormulaRead,
  scalarRead,
  type GraphWindowRead,
  type GraphReadScope
} from './metric-graph-read';
import { measuredCountRatio } from './metric-graph-count-ratio';
import { derivedSourceWindow } from './metric-derived-window';
import { graphWeighting, weightedSourceWindow, weightedWindow } from './metric-graph-weighting';

export type { GraphWindowRead } from './metric-graph-read';

export function maximumGraphWindow(read?: GraphWindowRead) {
  if (!read) return 86400;
  const control = read.input.temporalAggregation ?? '';
  if (read.change && control === 'rollup_samples:raw') return 86400;
  const prefix = control.indexOf('rollup_v2:');
  if (prefix < 0) return pointLimitedWindow(Number(read.input.step));
  const plan = readRollupControl(control.slice(prefix));
  if (!plan) return 0;
  if (plan.mode === 'calendar') return 86400;
  if (plan.mode === 'moving') return pointLimitedWindow(Number(read.input.step));
  return maximumFixedWindow(plan);
}

function maximumFixedWindow(plan: Extract<MetricQueryRow['rollupPlan'], { mode: 'fixed' }>) {
  let stride = plan.intervalSeconds;
  let padding = 0;
  for (const layer of plan.layers ?? []) {
    if (layer.kind !== 'time') continue;
    // Earlier bucket starts can fall on either side of a non-divisible outer boundary.
    if (layer.intervalSeconds % stride !== 0) padding += stride;
    stride = layer.intervalSeconds;
  }
  return pointLimitedWindow(stride, padding);
}

function pointLimitedWindow(stride: number, padding = 0) {
  if (!Number.isFinite(stride)) return 0;
  return Math.min(86400, stride * (HERTZBEAT_QUERY_LIMITS.metricPointsPerSeries - 1) - padding);
}

export function measuredSourceWindow(
  source: MetricSourceResult,
  scope: GraphReadScope,
  offset: number,
  step: number,
  control?: string,
  row?: MetricQueryRow
) {
  if (source.state !== 'ready' || !source.provenance) return undefined;
  if (source.provenance.queryMode === 'derived') return derivedSourceWindow(source, scope, offset, step, row);
  if (control && graphWeighting(control)) return weightedSourceWindow(source, scope, offset, step, control, row);
  const read = executedGraphRead(source, scope, offset);
  if (!read) return undefined;
  return nativeSourceWindow(source.series, read, scope, offset, step);
}

function nativeSourceWindow(
  series: MetricSeries[],
  read: IncidentRead,
  scope: GraphReadScope,
  offset: number,
  step: number
) {
  const { params, queryMode, datasource } = read;
  if (queryMode === 'rollup') {
    if (datasource === 'greptime-sql' && params.temporalAggregation?.startsWith('rollup_v2:'))
      return scalarRead(series, params, offset);
  } else if (read.query === params.temporalAggregation && matchesGraphScope(params, scope.query)) {
    return modifiedWindow(queryMode, datasource, series, params, offset, step);
  }
}

function modifiedWindow(
  mode: string | null | undefined,
  provider: string | null | undefined,
  series: MetricSeries[],
  params: Record<string, string>,
  offset: number,
  step: number
) {
  const control = params.temporalAggregation ?? '';
  if (!params.query?.trim() || params.limit !== undefined) return undefined;
  const temporal = modifiedTemporal(mode, provider, series, control);
  if (!temporal) return undefined;
  const input: Record<string, string> = { ...params, query: params.query.trim() };
  // The console resolves an effective step from the applied range. Retain it as the scheduled window slides.
  if (!temporal.startsWith('rollup_v2:')) input.step = String(step);
  return scalarRead(series, input, offset);
}

function modifiedTemporal(
  mode: string | null | undefined,
  provider: string | null | undefined,
  series: MetricSeries[],
  control: string
) {
  if (mode === 'interpolation' && provider === 'greptime-sql') {
    if (!series.every(s => s.sampleOrigins && s.points.every(([t, v]) => v === null || s.sampleOrigins?.[Number(t)])))
      return undefined;
    return interpolationTemporal(control);
  } else if (mode === 'type-modifier' && (provider === 'greptime-sql' || provider === 'Greptime-promql')) {
    return metricTypeTemporal(control);
  }
}

export function measuredFormulaWindow(
  ast: QueryFormulaNode,
  composition: MetricComposition,
  series: MetricSeries[],
  scope: GraphReadScope,
  step: number
): { provider: string; windowRead: GraphWindowRead } | undefined {
  if (ast.kind === 'binary' && ast.operator === '/') return measuredCountRatio(ast, composition, series, scope, step);
  if (ast.kind === 'binary' && ast.operator === '*') {
    const operand = ast.left.kind === 'typeModifier' ? ast.left : ast.right;
    const constant = operand === ast.left ? ast.right : ast.left;
    if (operand.kind !== 'typeModifier' || operand.modifier === 'weighted') return undefined;
    const factor = signedFormulaLiteral(constant);
    return factor !== undefined && Number.isFinite(factor)
      ? measuredDirectWindow(operand, composition, series, scope, step, factor)
      : undefined;
  }
  return measuredDirectWindow(ast, composition, series, scope, step);
}

function measuredDirectWindow(
  ast: QueryFormulaNode,
  composition: MetricComposition,
  series: MetricSeries[],
  scope: GraphReadScope,
  step: number,
  factor?: number
) {
  const direct = unwrapAbsoluteDifference(ast);
  if (!('operand' in direct) || direct.operand.kind !== 'ref') return undefined;
  const ref = direct.operand.name;
  const row = composition.plan.queries.find(r => r.refId === ref && !r.referenceJoin);
  if (!row) return undefined;
  if (direct.kind === 'rank') return measuredSelection(direct.rank, row, series, scope, step);
  if (direct.kind === 'outliers') return measuredSelection(direct.outliers, row, series, scope, step);
  if (direct.kind === 'series' && isMetricRateFunction(direct.name) && direct.name !== 'throughput')
    return measuredDifference(direct === ast ? direct.name : 'abs_diff', row, series, scope);
  if (direct.kind === 'interpolation' || direct.kind === 'typeModifier')
    return measuredModifier(direct, row, series, scope, step, factor);
}

function unwrapAbsoluteDifference(node: QueryFormulaNode) {
  if (node.kind === 'function' && node.name === 'abs' && node.operand.kind === 'series' && node.operand.name === 'diff')
    return node.operand;
  return node;
}

function measuredDifference(
  change: NonNullable<GraphWindowRead['change']>,
  row: MetricQueryRow,
  series: MetricSeries[],
  scope: GraphReadScope
) {
  if (row.rollupPlan?.layers?.length) return undefined;
  const offset = row.timeShiftSeconds ?? 0;
  const read = modifiedFormulaRead(row, 'observations', observationControl(row), scope, offset);
  if (read?.datasource !== 'greptime-sql' || read.params.limit !== undefined || !read.params.query?.trim())
    return undefined;
  const native = scalarRead(series, { ...read.params, query: read.params.query.trim() }, offset);
  return native && { provider: read.datasource, windowRead: { ...native, change } };
}

function measuredModifier(
  ast: Extract<QueryFormulaNode, { kind: 'interpolation' | 'typeModifier' }>,
  row: MetricQueryRow,
  series: MetricSeries[],
  scope: GraphReadScope,
  step: number,
  factor?: number
) {
  const offset = row.timeShiftSeconds ?? 0;
  const modifier = ast.kind === 'typeModifier' ? { typeModifier: ast.modifier } : { interpolation: ast.interpolation };
  const control = metricTemporalControl({ ...row, ...modifier });
  const weighted = modifier.typeModifier === 'weighted';
  const mode = ast.kind === 'typeModifier' ? 'type-modifier' : 'interpolation';
  const read = modifiedFormulaRead(row, weighted ? 'weighted' : mode, control, scope, offset);
  if (!read || !control) return undefined;
  const native = weighted
    ? weightedWindow(read, series, offset, step, control)
    : modifiedWindow(mode, read.datasource, series, read.params, offset, step);
  if (!native) return undefined;
  const windowRead = factor === undefined ? native : factoredWindow(read, native, factor);
  return windowRead && { provider: read.datasource, windowRead };
}

function factoredWindow(read: IncidentRead, native: GraphWindowRead, factor: number) {
  const units = new Set<string | null>();
  for (const frame of read.frames) {
    const fields = frame.schema?.fields;
    if (fields?.length !== 2 || fields[0]?.type !== 'time' || fields[1]?.type !== 'number') return undefined;
    units.add(fields[1].unit);
  }
  if (units.size !== 1) return undefined;
  return { ...native, sourceUnit: [...units][0] ?? undefined, factor };
}

function measuredSelection(
  selection: MetricWindowSelection,
  row: MetricQueryRow,
  series: MetricSeries[],
  scope: GraphReadScope,
  step: number
) {
  if (row.interpolation || row.typeModifier) return undefined;
  const offset = row.timeShiftSeconds ?? 0;
  // Population selection reads its original peer samples even when the ordinary row uses automatic gauge weighting.
  const populationRow = { ...row, autoWeight: false };
  const temporal = metricTemporalControl(populationRow) ?? 'raw';
  const provider = populationRow.rollupPlan ? 'greptime-sql' : 'Greptime-promql';
  const read = modifiedFormulaRead(
    populationRow,
    selectionMode(selection),
    selectionTimeControl(selection, temporal),
    scope,
    offset
  );
  if (!read || read.datasource !== provider || read.params.limit !== undefined) return undefined;
  const input = { ...read.params, query: row.metric.trim() };
  const windowRead = scalarRead(
    series,
    provider === 'Greptime-promql' ? { ...input, step: String(step) } : input,
    offset
  );
  return windowRead && { provider, windowRead };
}
