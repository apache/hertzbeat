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

import { signedFormulaLiteral } from '@/shared/query-context/query-formula-literal';
import { evaluateMetricFormula, type MetricFormulaNode } from './metric-formula';
import { evaluateMetricPoints, integralUnit, operandRefs } from './metric-series-functions';
import type { MetricQueryRow } from './metric-plan';
import { missingMetricSample, type MetricFormulaResult, type MetricSourceResult } from './metric-composition';
import { commonBucketEdges, metricLabelIdentity, metricNumber, metricPoints, type MetricSeries } from './metric-series';

export function evaluateMetricExpression(
  id: string,
  ast: MetricFormulaNode,
  sources: MetricSourceResult[],
  rows: Pick<MetricQueryRow, 'refId' | 'groupBy'>[]
): MetricFormulaResult {
  const references = operandRefs(ast);
  const dependencies = references.map(ref => sources.find(source => source.refId === ref));
  const base = { id, expression: '', series: [] };
  if (dependencies.some(source => !source || (source.state !== 'ready' && source.state !== 'empty')))
    return { ...base, state: 'unavailable', reason: 'source' };
  const groups = references.map(ref => normalizedGrouping(rows.find(row => row.refId === ref)?.groupBy));
  if (new Set(groups).size > 1) return { ...base, state: 'unavailable', reason: 'grouping' };
  const inputs = dependencies.filter((source): source is MetricSourceResult => Boolean(source));
  if (!inputs.length) inputs.push(...sources.filter(source => source.state === 'ready').slice(0, 1));
  const direct = directMetricResult(id, ast, inputs);
  if (direct) return direct;
  const matched = matchSeries(inputs);
  if (!matched) return { ...base, state: 'empty', reason: 'labels' };
  const evaluated = matched.map((series, index) => evaluateGroup(id, ast, references, series, inputs, index));
  if (evaluated.some(item => item === null)) return { ...base, state: 'unavailable', reason: 'unit' };
  const series = evaluated.filter((item): item is MetricSeries => item !== null);
  return {
    ...base,
    state: series.some(item => metricPoints(item).length > 0) ? 'ready' : 'empty',
    series,
    ...(series.some(item => item.points.some(point => point[1] === null)) ? { reason: 'samples' as const } : {})
  };
}
function directMetricResult(
  id: string,
  ast: MetricFormulaNode,
  inputs: MetricSourceResult[]
): MetricFormulaResult | undefined {
  const source = inputs[0];
  const histogram = inputs.some(input => input.series.some(series => series.histograms));
  const mode = source?.provenance?.queryMode ?? '';
  if (ast.kind === 'ref' && source && (histogram || ['interpolation', 'type-modifier', 'weighted'].includes(mode))) {
    const series = source.series.map((item, i) => ({ ...item, key: `${id}-${i}`, refId: id, name: id }));
    return { id, expression: '', state: source.state === 'ready' ? 'ready' : 'empty', series };
  }
  return histogram ? { id, expression: '', state: 'unavailable', series: [], reason: 'samples' } : undefined;
}

function normalizedGrouping(value?: string) {
  return [
    ...new Set(
      (value ?? '')
        .split(',')
        .map(key => key.trim())
        .filter(Boolean)
    )
  ]
    .sort()
    .join(',');
}
function matchSeries(sources: MetricSourceResult[]) {
  const indexes = sources.map(source => {
    const index = new Map<string, MetricSeries[]>();
    for (const series of source.series) {
      const key = metricLabelIdentity(series);
      index.set(key, [...(index.get(key) ?? []), series]);
    }
    return index;
  });
  if (indexes.some(index => [...index.values()].some(series => series.length !== 1))) return undefined;
  return [...new Set(indexes.flatMap(index => [...index.keys()]))]
    .sort()
    .map(key => indexes.map(index => index.get(key)?.[0]));
}
function evaluateGroup(
  id: string,
  ast: MetricFormulaNode,
  refs: string[],
  inputs: Array<MetricSeries | undefined>,
  sources: MetricSourceResult[],
  index: number
): MetricSeries | null {
  const units = Object.fromEntries(inputs.map((series, i) => [refs[i] ?? '', series?.unit]));
  const unit = formulaUnit(ast, units);
  if (unit === false) return null;
  const points = evaluateMetricPoints(
    ast,
    refs,
    inputs.map((series, i) => sampleMap(series, sources[i]))
  );
  return {
    key: `${id}-${index}`,
    refId: id,
    name: id,
    labels: Object.fromEntries(Object.entries(inputs.find(Boolean)!.labels).filter(([key]) => key !== '__name__')),
    unit,
    bucketEdges: commonBucketEdges(inputs),
    points,
    allowsGaps: true
  };
}
function sampleMap(series: MetricSeries | undefined, source?: MetricSourceResult) {
  const samples = new Map<number, number | null>();
  for (const [time, sample] of series?.points ?? []) {
    const timestamp = metricNumber(time);
    if (timestamp === undefined) continue;
    if (sample === null && series?.allowsGaps) {
      // SQL rollups mark an unobserved bucket. Only a reported PromQL NaN can be clamped.
      samples.set(timestamp, missingMetricSample(source, timestamp) ? null : NaN);
    } else {
      const value = metricNumber(sample);
      if (value !== undefined) samples.set(timestamp, value);
    }
  }
  return samples;
}
function formulaUnit(node: MetricFormulaNode, units: Record<string, string | undefined>): string | undefined | false {
  if (node.kind === 'number') return undefined;
  if (node.kind === 'ref') return units[node.name];
  if (node.kind === 'series') {
    const input = formulaUnit(node.operand, units);
    return node.name === 'integral' ? integralUnit(input) : input;
  }
  if (node.kind === 'function') {
    const input = formulaUnit(node.operand, units);
    if (input === false) return false;
    return node.name === 'abs' ? input : undefined;
  }
  if ('operand' in node) return formulaUnit(node.operand, units);
  const left = formulaUnit(node.left, units);
  const right = formulaUnit(node.right, units);
  if (left === false || right === false) return false;
  return combinedUnit(node, left, right);
}
function combinedUnit(
  node: Extract<MetricFormulaNode, { kind: 'binary' }>,
  left: string | undefined,
  right: string | undefined
) {
  switch (node.operator) {
    case 'pow':
      return powerUnit(node.right, left);
    case 'minimum':
    case 'maximum':
      // A bound computable without samples or history is in the measured operand's unit.
      if (evaluateMetricFormula(node.left, {}) !== null) return right;
      if (evaluateMetricFormula(node.right, {}) !== null) return left;
      return matchingUnit(left, right);
    case '+':
    case '-':
      return matchingUnit(left, right);
  }
  if (signedFormulaLiteral(node.right) !== undefined) return left;
  if (node.operator === '*' && signedFormulaLiteral(node.left) !== undefined) return right;
  return undefined;
}

function matchingUnit(left?: string, right?: string) {
  if (left && right) return left === right ? left : false;
  return undefined;
}

function powerUnit(exponent: MetricFormulaNode, base: string | undefined) {
  return exponent.kind === 'number' && exponent.value === 1 ? base : undefined;
}
