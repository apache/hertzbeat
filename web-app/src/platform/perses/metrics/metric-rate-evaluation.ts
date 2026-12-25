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

import type { MetricRateFunction } from '@/shared/query-context/metric-series-function';
import { evaluateMetricWindowFunction } from './metric-regression';
import { evaluateMetricCount, withRequestedTags } from './metric-group-functions';
import { evaluateMetricExpression } from './metric-expression';
import type { MetricFormulaNode } from './metric-formula';
import type { MetricFormulaResult, MetricSourceResult } from './metric-composition';
import type { MetricQueryRow } from './metric-plan';
import {
  isRateNode,
  isCountNode,
  type CountNode,
  isWindowNode,
  type WindowNode,
  needsObservation,
  observationControl,
  operandTimeline,
  formulaTimeline,
  type RateNode,
  type SampleTimeline
} from './metric-rate-control';
import { groupRateSeries } from './metric-rate-grouping';
import { elapsedSeries, rateSeries } from './metric-rate-series';
import { operandRefs } from './metric-series-functions';
import type { MetricSeries } from './metric-series';

function transformed(name: MetricRateFunction, inputs: MetricSeries[], rows: MetricQueryRow[]) {
  if (inputs.some(input => input.histograms)) return undefined;
  if (name === 'dt') return elapsedSeries(inputs);
  const output: MetricSeries[] = [];
  for (const input of inputs) {
    const next = rateSeries(name, input, rows);
    if (!next) return undefined;
    output.push(next);
  }
  return output;
}

function observedOperand(ast: MetricFormulaNode, input: MetricSourceResult, row: MetricQueryRow) {
  if (ast.kind === 'ref') return input.series;
  const output: MetricSeries[] = [];
  for (const series of input.series) {
    const evaluated = evaluateMetricExpression(input.refId, ast, [{ ...input, series: [series] }], [row]);
    if (evaluated.state === 'unavailable') return undefined;
    output.push(...evaluated.series);
  }
  return output;
}

function isReadable(source: MetricSourceResult) {
  return source.state === 'ready' || source.state === 'empty';
}

function ratePerStream(
  name: MetricRateFunction,
  operand: MetricFormulaNode,
  observed: MetricSourceResult,
  row: MetricQueryRow
): RateResult {
  if (!isReadable(observed)) return { reason: 'source' };
  const inputs = observedOperand(operand, observed, row);
  if (!inputs) return { reason: 'samples' };
  const result = transformed(name, inputs, [row]);
  if (!result) return { reason: 'samples' };
  return { series: name === 'dt' ? result : groupRateSeries(result, row) };
}

function needsPhysicalInput(name: MetricRateFunction) {
  return name === 'dt' || name === 'diff' || name === 'monotonic_diff';
}

type FailureReason = NonNullable<MetricFormulaResult['reason']>;
type RateResult = { series: MetricSeries[] } | { reason: FailureReason };
type RateInputs = {
  sources: MetricSourceResult[];
  rows: MetricQueryRow[];
  authored: Map<string, MetricQueryRow>;
  physical: Map<string, MetricSourceResult>;
  lineage: Map<string, MetricQueryRow[]>;
  reason?: FailureReason;
};

function groupedInput(source: MetricSourceResult, inputs: RateInputs, timeline: SampleTimeline) {
  if (!needsObservation(timeline, inputs.authored.get(source.refId))) return source;
  const physical = inputs.physical.get(source.refId);
  if (!physical || !isReadable(physical)) return physical ?? source;
  return { ...physical, series: groupRateSeries(physical.series, inputs.authored.get(source.refId)!) };
}

function evaluateRate(
  rate: RateNode,
  operand: MetricFormulaNode,
  originals: MetricQueryRow[],
  inputs: RateInputs
): RateResult {
  const { name } = rate;
  const refs = operandRefs(operand);
  const single = refs.length === 1 ? inputs.physical.get(refs[0]!) : undefined;
  if (name !== 'throughput' && single) return ratePerStream(name, operand, single, originals[0]!);
  // Legacy PromQL exposes evaluation ticks after spatial aggregation. Neither establishes adjacent submissions.
  if (needsPhysicalInput(name) && refs.some(ref => inputs.authored.has(ref) && !inputs.physical.has(ref)))
    return { reason: 'samples' };
  const relevant = inputs.sources.filter(source => refs.includes(source.refId));
  const sources = relevant.map(source => groupedInput(source, inputs, operandTimeline(rate)));
  const result = evaluateMetricExpression('operand', operand, sources, inputs.rows);
  if (result.state === 'unavailable') return { reason: result.reason ?? 'source' };
  if (!originals.length) return { reason: 'samples' };
  const series = transformed(name, result.series, originals);
  return series ? { series } : { reason: name === 'throughput' ? 'bucket' : 'samples' };
}

type RefNode = Extract<MetricFormulaNode, { kind: 'ref' }>;

// Bind a label-filtered view of the source so scalar cutoffs and native gaps retain their distinct meanings.
function filteredRef(node: RefNode, inputs: RateInputs): RefNode {
  const row = inputs.rows.find(item => item.refId === node.name);
  const source = inputs.sources.find(item => item.refId === node.name);
  if (!row?.groupBy || !source) return node;
  const { groupBy } = row;
  const refId = '$' + inputs.sources.length;
  const filter = (input: MetricSourceResult) => ({ ...input, refId, series: withRequestedTags(input.series, groupBy) });
  inputs.sources.push(filter(source));
  const authored = inputs.authored.get(node.name);
  const physical = inputs.physical.get(node.name);
  if (authored) inputs.authored.set(refId, authored);
  if (physical) inputs.physical.set(refId, filter(physical));
  inputs.rows.push({ ...row, refId });
  inputs.lineage.set(refId, inputs.lineage.get(node.name) ?? []);
  return { kind: 'ref', name: refId };
}

function materialize(node: RateNode | CountNode | WindowNode, operand: MetricFormulaNode, inputs: RateInputs): RefNode {
  const refs = operandRefs(operand);
  const originals = [...new Set(refs.flatMap(ref => inputs.lineage.get(ref) ?? []))];
  const grouping = inputs.rows.find(row => row.refId === refs[0])?.groupBy;
  let result: RateResult;
  if (isRateNode(node)) {
    result = evaluateRate(node, operand, originals, inputs);
  } else {
    const sources = inputs.sources
      .filter(source => refs.includes(source.refId))
      .map(source => groupedInput(source, inputs, 'grouped'));
    result = isCountNode(node)
      ? evaluateMetricCount(node.name, operand, sources, inputs.rows)
      : evaluateMetricWindowFunction(node.name, operand, sources, inputs.rows);
  }
  if ('reason' in result) inputs.reason ??= result.reason;
  const refId = '$' + inputs.sources.length;
  const groupBy = node.name === 'dt' || isCountNode(node) ? '' : grouping;
  inputs.rows.push({ refId, metric: '', groupBy });
  inputs.lineage.set(refId, originals);
  inputs.sources.push({
    refId,
    state: 'ready',
    series: 'series' in result ? result.series : [],
    provenance: { datasource: 'greptime-sql', queryMode: 'formula' }
  });
  return { kind: 'ref', name: refId };
}

// Replace each rate node with a private evaluated operand. Public source rows keep their ordinary query results.
export function bindMetricRates(
  ast: MetricFormulaNode,
  queries: MetricQueryRow[],
  ordinary: MetricSourceResult[],
  observations: MetricSourceResult[],
  inherited?: SampleTimeline
) {
  const timeline = formulaTimeline(ast) ?? inherited;
  if (!timeline) return { ast, sources: ordinary, rows: queries, reason: undefined };
  const authored = new Map(queries.map(row => [row.refId, row]));
  const physical = new Map(
    observations
      .filter(source => {
        const row = authored.get(source.refId);
        return row && observationControl(row);
      })
      .map(source => [source.refId, source])
  );
  const inputs: RateInputs = {
    sources: [...ordinary],
    rows: queries.map(row => {
      const group = row.rollupPlan?.layers?.filter(layer => layer.kind === 'space').at(-1);
      return group ? { ...row, groupBy: group.groupBy } : row;
    }),
    authored,
    physical,
    lineage: new Map(queries.map(row => [row.refId, [row]]))
  };
  function bind(node: MetricFormulaNode, excludeMissing = false): MetricFormulaNode {
    if (node.kind === 'binary') {
      return {
        ...node,
        left: bind(node.left, excludeMissing),
        right: bind(node.right, excludeMissing)
      };
    }
    if (node.kind === 'series' && node.name === 'exclude_null') return bind(node.operand, true);
    if (isCountNode(node) || isRateNode(node) || isWindowNode(node)) {
      const ref = materialize(node, bind(node.operand), inputs);
      return excludeMissing ? filteredRef(ref, inputs) : ref;
    }
    if ('operand' in node) return { ...node, operand: bind(node.operand, excludeMissing) };
    return excludeMissing && node.kind === 'ref' ? filteredRef(node, inputs) : node;
  }
  const expression = bind(ast);
  const refs = operandRefs(expression);
  const sources = inputs.sources.map(source =>
    refs.includes(source.refId) ? groupedInput(source, inputs, timeline) : source
  );
  return { ast: expression, sources, rows: inputs.rows, reason: inputs.reason };
}
