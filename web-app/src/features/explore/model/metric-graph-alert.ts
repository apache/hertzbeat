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
  metricDisplayScale,
  metricNumber,
  metricOutputStep,
  metricTemporalControl,
  type MetricQueryRow,
  readRollupControl,
  type MetricComposition,
  type MetricSeries,
  type MetricSourceResult,
  type MetricView
} from '@/platform/perses';
import type { ExactTimeWindow } from '@/shared/query-context';
import { metricTypeTemporal } from '@/shared/query-context/metric-type-modifier';
import { interpolationTemporal } from '@/shared/query-context/metric-interpolation-function';
import { parseQueryFormula, type QueryFormulaNode } from '@/shared/query-context/query-formula';
import { measuredFormulaWindow, measuredSourceWindow, type GraphWindowRead } from './metric-graph-window';
import type { MetricExploreQuery } from './explore-query';
import type { MetricConsole } from './explore-signal-contract';
import type { GraphReadScope } from './metric-graph-read';
import { graphWeighting } from './metric-graph-weighting';
import { metricAlertFormula } from './metric-alert-formula';

import {
  displayedDistribution,
  graphDistribution,
  measuredHistogramCounts,
  scalarExpression
} from './metric-graph-distribution';

import type { GraphAlertOutput } from './metric-graph-threshold-expression';

export {
  graphAlertComparisons,
  graphThresholdExpression,
  type GraphAlertOutput,
  type GraphAlertReducer
} from './metric-graph-threshold-expression';

export function graphAlertOutputs(
  query: MetricExploreQuery,
  data: MetricConsole,
  series: MetricSeries[],
  view: MetricView,
  window: ExactTimeWindow
): GraphAlertOutput[] {
  const rangeMs = window.to - window.from;
  const composition = data.composition;
  const scope = { query, reads: data.incidentReads, window };
  const targetUnit = view.mode === 'chart' || view.mode === 'split' ? view.chart?.displayUnit : undefined;
  if (!composition) {
    const source = { refId: 'a', state: 'ready', series, provenance: data } satisfies MetricSourceResult;
    const output = sourceOutput(
      source,
      query.query ?? 'A',
      consoleStep(rangeMs, query.step, query.temporalAggregation),
      scope
    );
    return view.hidden.includes(output.id) ? [] : [displayOutput(output, targetUnit)];
  }
  const sources = composition.plan.queries.flatMap(row => {
    const source = composition.sources.find(item => item.refId === row.refId);
    if (!source) return [];
    return [
      sourceOutput(
        source,
        row.alias?.trim() || row.metric,
        consoleStep(rangeMs, metricOutputStep(row)),
        scope,
        row.timeShiftSeconds,
        row
      )
    ];
  });
  const formulas = formulaOutputs(composition, sources, scope, consoleStep(rangeMs));
  return [...sources, ...formulas].filter(s => !view.hidden.includes(s.id)).map(s => displayOutput(s, targetUnit));
}

function formulaOutputs(
  composition: MetricComposition,
  sources: GraphAlertOutput[],
  scope: GraphReadScope,
  fallbackStep: number
) {
  return composition.plan.formulas.flatMap(row => {
    const observed = composition.formulas.find(f => f.id === row.id);
    if (!observed) return [];
    const { ast, references } = parseQueryFormula(row.expression, 'metrics');
    const operands = sources.filter(s => references.includes(s.id));
    const first = operands[0];
    const step = first?.step ?? fallbackStep;
    // An unmatched operand has only gaps and contributes no unit to the evaluated formula.
    const measured = observed.series.filter(
      s => s.histograms?.length || s.points.some(point => metricNumber(point[1]) !== undefined)
    );
    const native = observed.state === 'ready' && measuredFormulaWindow(ast, composition, measured, scope, step);
    return [
      measuredOutput(
        {
          id: row.id,
          ...(first?.source && { source: first.source }),
          name: row.alias?.trim() || row.expression,
          step,
          provider: first?.provider,
          expression: observed.state === 'ready' ? formulaExpression(ast, operands) : undefined,
          ...native
        },
        measured
      )
    ];
  });
}

function formulaExpression(ast: QueryFormulaNode, operands: GraphAlertOutput[]) {
  const first = operands[0];
  if (!first || operands.some(s => s.step !== first.step || s.provider !== first.provider)) return undefined;
  const expressions = new Map(operands.flatMap(s => (s.expression ? [[s.id, s.expression] as const] : [])));
  return metricAlertFormula(ast, expressions);
}

function sourceOutput(
  source: MetricSourceResult,
  name: string,
  step: number,
  scope: GraphReadScope,
  shiftSeconds = 0,
  row?: MetricQueryRow
) {
  const control = row ? metricTemporalControl(row) : scope.query.temporalAggregation;
  const self = scope.query.source === 'self';
  const joined = row?.referenceJoin ?? scope.query.referenceJoin;
  const identity = {
    id: source.refId,
    ...(self && { source: 'self' as const }),
    name,
    step,
    provider: source.provenance?.datasource ?? undefined
  };
  if (joined) return measuredOutput({ ...identity, expression: undefined }, source.series);
  const distribution = graphDistribution(source, scope, shiftSeconds, row);
  return measuredOutput(
    {
      ...identity,
      distribution,
      windowRead: measuredSourceWindow(source, scope, shiftSeconds, step, control, row),
      expression: graphWeighting(control) && !distribution ? undefined : scalarExpression(source, self, shiftSeconds)
    },
    source.series
  );
}

function measuredOutput(output: Omit<GraphAlertOutput, 'unit'>, series: MetricSeries[]): GraphAlertOutput {
  const units = new Set(series.map(s => s.unit));
  const control = output.windowRead?.input.temporalAggregation ?? '';
  const temporal = interpolationTemporal(control) ?? metricTypeTemporal(control);
  const buckets = temporal ? readRollupControl(temporal) : undefined;
  return {
    ...output,
    step:
      buckets?.mode === 'fixed'
        ? Math.max(
            buckets.intervalSeconds,
            ...(buckets.layers ?? []).map(l => (l.kind === 'time' ? l.intervalSeconds : 0))
          )
        : output.step,
    histogramCount: measuredHistogramCounts(series),
    unit: thresholdUnit(output.windowRead, units.size === 1 ? series[0]?.unit : undefined),
    expression: units.size === 1 ? output.expression : undefined
  };
}

function thresholdUnit(read: GraphWindowRead | undefined, graphUnit: string | undefined) {
  if (read?.countRatioDenominator) return read.sourceUnit ? '1' : undefined;
  return graphUnit;
}

function displayOutput(output: GraphAlertOutput, target: NonNullable<MetricView['chart']>['displayUnit']) {
  if (!target || target === 'auto' || target === 'source') return output;
  output = { ...output, distribution: displayedDistribution(output.distribution, target) };
  const scale = metricDisplayScale([output.unit], target);
  if (scale === undefined) return { ...output, expression: undefined, windowRead: undefined };
  if (output.windowRead) return { ...output, unit: target, windowRead: { ...output.windowRead, scale } };
  const expression = !output.expression || scale === 1 ? output.expression : `((${output.expression}) * ${scale})`;
  return { ...output, unit: target, expression };
}

// The bounded console includes both ends of the range in its per-series point budget.
function consoleStep(rangeMs: number, requested?: string | number, temporal?: string) {
  const minimum = Math.ceil(rangeMs / (1000 * (HERTZBEAT_QUERY_LIMITS.metricPointsPerSeries - 1)));
  const rollup = /^(?:rollup|nested)_(?:avg|sum|min|max|count)_([1-9][0-9]*)(?:_after_|$)/u.exec(
    metricTypeTemporal(temporal ?? '') ?? temporal ?? ''
  );
  return Math.max(minimum, Number(requested) || Number(rollup?.[1]) || automaticStep(rangeMs));
}

function automaticStep(rangeMs: number) {
  if (rangeMs <= 3_600_000) return 30;
  if (rangeMs <= 21_600_000) return 60;
  return rangeMs <= 86_400_000 ? 300 : 900;
}
