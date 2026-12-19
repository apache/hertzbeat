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

import {
  isMetricCountFunction,
  type MetricCountFunction,
  isMetricRateFunction,
  isMetricSmoothingFunction,
  isMetricRegressionFunction,
  type MetricRegressionFunction,
  type MetricRateFunction
} from '@/shared/query-context/metric-series-function';
import { parseMetricFormula, type MetricFormulaNode } from './metric-formula';
import type { MetricQueryRow } from './metric-plan';
import type { MetricEvaluationPlan } from './metric-comparison-plan';
import type { CalendarBinding } from './metric-calendar-plan';

export type RateNode = Extract<MetricFormulaNode, { kind: 'series' }> & { name: MetricRateFunction };

export type CountNode = Extract<MetricFormulaNode, { kind: 'series' }> & { name: MetricCountFunction };

export type WindowNode = Extract<MetricFormulaNode, { kind: 'series' }> & {
  name: MetricRegressionFunction | 'autosmooth';
};

export function isWindowNode(node: MetricFormulaNode): node is WindowNode {
  return node.kind === 'series' && (node.name === 'autosmooth' || isMetricRegressionFunction(node.name));
}

export function isCountNode(node: MetricFormulaNode): node is CountNode {
  return node.kind === 'series' && isMetricCountFunction(node.name);
}

export function isRateNode(node: MetricFormulaNode): node is RateNode {
  return node.kind === 'series' && isMetricRateFunction(node.name);
}

export function observationControl(row: MetricQueryRow): `rollup_samples:${string}` | undefined {
  if (row.interpolation || row.typeModifier) return undefined;
  if (row.rollupPlan) return `rollup_samples:rollup_v2:${JSON.stringify(row.rollupPlan)}`;
  if (!row.rollup && (!row.temporalAggregation || row.temporalAggregation === 'raw')) return 'rollup_samples:raw';
  return undefined;
}

export type SampleTimeline = 'physical' | 'grouped' | 'buckets' | undefined;

function groupedFunction(name: string) {
  return isMetricCountFunction(name) || isMetricSmoothingFunction(name) || isMetricRegressionFunction(name);
}

export function formulaTimeline(node: MetricFormulaNode): SampleTimeline {
  if (node.kind === 'binary') {
    const left = formulaTimeline(node.left);
    return left === 'grouped' ? left : (formulaTimeline(node.right) ?? left);
  }
  if (['forecast', 'anomalies'].includes(node.kind)) return 'grouped';
  if (node.kind === 'series') {
    if (groupedFunction(node.name)) return 'grouped';
    if (node.name === 'exclude_null') return formulaTimeline(node.operand) ?? 'buckets';
    if (isMetricRateFunction(node.name)) return node.name === 'throughput' ? 'buckets' : 'grouped';
  }
  return 'operand' in node ? formulaTimeline(node.operand) : undefined;
}

export function operandTimeline(rate: RateNode | CountNode): SampleTimeline {
  if (isCountNode(rate)) return 'grouped';
  return rate.name === 'throughput' ? formulaTimeline(rate.operand) : 'physical';
}

// Authored rollups already carry the complete grouped timeline, including breaks between physical streams.
export function needsObservation(timeline: SampleTimeline, row: MetricQueryRow | undefined) {
  return (
    timeline === 'physical' ||
    (timeline === 'grouped' && row !== undefined && observationControl(row) === 'rollup_samples:raw')
  );
}

export function observationReferences(plan: MetricEvaluationPlan, calendars: CalendarBinding[] = []) {
  const refs = new Set<string>();
  const rows = new Map(plan.queries.map(row => [row.refId, row]));
  const bindings = new Map(calendars.map(binding => [binding.refId, binding]));
  const inputs = new Map(calendars.flatMap(binding => binding.inputs.map(input => [input.refId, input] as const)));
  function visit(node: MetricFormulaNode, timeline: SampleTimeline) {
    if (node.kind === 'binary') {
      visit(node.left, timeline);
      visit(node.right, timeline);
    } else if (node.kind === 'ref' && needsObservation(timeline, rows.get(node.name))) {
      refs.add(node.name);
      const binding = bindings.get(node.name);
      if (binding) visit(binding.ast, formulaTimeline(binding.ast) ?? timeline);
      for (const read of inputs.get(node.name)?.reads ?? []) refs.add(read.source);
    } else if ('operand' in node) {
      visit(node.operand, isRateNode(node) || isCountNode(node) ? operandTimeline(node) : timeline);
    }
  }
  for (const binding of calendars) {
    visit(binding.ast, formulaTimeline(binding.ast));
  }
  for (const formula of plan.formulas) {
    const ast = formula.ast ?? parseMetricFormula(formula.expression).ast;
    const timeline = formulaTimeline(ast);
    if (timeline) visit(ast, timeline);
  }
  return refs;
}
