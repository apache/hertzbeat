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

import { evaluateMetricFormula, type MetricFormulaNode } from './metric-formula';
import { binary64Units, metricSampleTotal, roundedBinary64 } from './metric-sample-total';

type SeriesNode = Extract<MetricFormulaNode, { kind: 'series' }>;

export function evaluateMetricPoints(ast: MetricFormulaNode, refs: string[], inputs: Map<number, number | null>[]) {
  const timestamps = [...new Set(inputs.flatMap(input => [...input.keys()]))].sort((a, b) => a - b);
  const histories = new Map<SeriesNode, ReturnType<typeof seriesHistory>>();
  return timestamps.map(time => {
    const values: Record<string, number | null> = {};
    refs.forEach((ref, i) => {
      const value = inputs[i]?.get(time);
      if (value !== undefined) values[ref] = value;
    });
    const result = evaluateMetricFormula(ast, values, (node, operand) => {
      let history = histories.get(node);
      if (!history) {
        history = seriesHistory(node);
        histories.set(node, history);
      }
      // A timestamp contributed only by a sibling expression is outside this operand's series.
      if (history.refs.length && !history.refs.some(ref => Object.hasOwn(values, ref))) return null;
      return history.next(time, operand);
    });
    return [time, result];
  });
}

export function operandRefs(node: MetricFormulaNode): string[] {
  if (node.kind === 'number') return [];
  if (node.kind === 'ref') return [node.name];
  return node.kind === 'binary'
    ? [...new Set([...operandRefs(node.left), ...operandRefs(node.right)])]
    : operandRefs(node.operand);
}

function seriesHistory(node: SeriesNode) {
  const refs = operandRefs(node.operand);
  if (node.name === 'cumsum' || node.name === 'integral') return { refs, next: cumulative(node.name) };
  const [operation, suffix] = node.name.split('_');
  if (operation === 'ewma') return { refs, next: exponentialMean(Number(suffix ?? 20)) };
  const span = Number(suffix ?? 3);
  const window: number[] = [];
  return {
    refs,
    next(_time: number, value: number | null) {
      if (value === null || !Number.isFinite(value)) {
        window.length = 0;
        return value;
      }
      window.push(value);
      if (window.length > span) window.shift();
      if (window.length < span) return null;
      return operation === 'median' ? median(window) : metricSampleTotal(window, true);
    }
  };
}

function median(window: number[]) {
  return [...window].sort((a, b) => a - b)[Math.floor(window.length / 2)]!;
}

function exponentialMean(span: number) {
  const weight = 2 / (span + 1);
  let previous: number | undefined;
  return (_time: number, value: number | null) => {
    if (value === null || !Number.isFinite(value)) {
      previous = undefined;
      return value;
    }
    if (previous === undefined || span === 1) previous = value;
    else {
      const change = value - previous;
      previous = Number.isFinite(change) ? previous + weight * change : (1 - weight) * previous + weight * value;
    }
    return previous;
  };
}

function cumulative(name: 'cumsum' | 'integral') {
  // Integral terms multiply two binary64-unit differences. Divide out the extra scale and convert ms to s.
  const divisor = name === 'integral' ? binary64Units(1000) : 1n;
  let total = 0n;
  let previous: { time: bigint; value: bigint } | undefined;
  return (time: number, value: number | null) => {
    if (value === null || !Number.isFinite(value)) {
      previous = undefined;
      return value;
    }
    const sample = binary64Units(value);
    if (name === 'cumsum') total += sample;
    else {
      const prior = previous;
      previous = { time: binary64Units(time), value: sample };
      if (!prior) return null;
      total += (previous.time - prior.time) * (sample - prior.value);
    }
    const result = roundedBinary64(total, divisor);
    return Number.isFinite(result) ? result : null;
  };
}

export function integralUnit(unit: string | undefined | false) {
  if (!unit) return unit;
  if (unit === '1') return 's';
  if (unit.endsWith('/s')) return unit.slice(0, -2) || '1';
  return (unit.includes('/') ? '(' + unit + ')' : unit) + '.s';
}
