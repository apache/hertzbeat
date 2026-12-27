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

import { PERIODIC_METRIC_EXPRESSION_LIMIT } from '@/shared/navigation/metric-alert-draft';
import { evaluateQueryFormula, type QueryFormulaNode } from '@/shared/query-context/query-formula';

type Term = { text: string; kind: 'number' | 'selector' | 'calculation' };

export function finiteMetricVector(expression: string) {
  return `(((${expression}) > -Inf) < +Inf)`;
}

// Attach the offset to each generated selector, including every OR alternative,
// before applying range functions or aggregations. Braces within quoted labels are data.
const metricSelector = /(\{(?:"(?:\\.|[^"\\])*"|[^{}"])*\}(?:\[\d+[smhd]\])?)(?: offset (\d+)s)?/gu;

export function shiftMetricAlertSource(query: string, seconds: number) {
  if (seconds === 0) return query;
  const shifted = query.replace(
    metricSelector,
    (_match, selector: string, offset?: string) => `${selector} offset ${seconds + Number(offset ?? 0)}s`
  );
  return shifted === query ? undefined : shifted;
}

/** Only measured, finite values can participate in further arithmetic or window aggregation. */
export function metricAlertFormula(ast: QueryFormulaNode, sources: Map<string, string>) {
  const result = translate(ast, sources);
  return result && result.kind !== 'number' ? result.text : undefined;
}

function translate(node: QueryFormulaNode, sources: Map<string, string>, seconds = 0): Term | undefined {
  if (node.kind === 'number') return { text: String(node.value), kind: 'number' };
  if (node.kind === 'calendar') return undefined;
  if (node.kind === 'shift') return translate(node.operand, sources, seconds + node.seconds);
  if (node.kind === 'ref') return selectorTerm(sources.get(node.name), seconds);
  if (node.kind === 'binary') return binary(node, sources, seconds);
  const operand = translate(node.operand, sources, seconds);
  if (!operand) return undefined;
  if (operand.kind === 'number') return constant({ ...node, operand: literal(operand) });
  return unaryTerm(node, operand);
}

function unaryTerm(node: Extract<QueryFormulaNode, { operand: QueryFormulaNode }>, operand: Term): Term | undefined {
  if (node.kind === 'unary') return { text: `${node.sign}(${operandText(operand)})`, kind: 'calculation' };
  if (node.kind === 'function' || (node.kind === 'scalar' && ['floor', 'ceil'].includes(node.name))) {
    return { text: `${node.name}(${operandText(operand)})`, kind: 'calculation' };
  }
  if (node.kind === 'scalar' && (node.name === 'cutoff_min' || node.name === 'cutoff_max')) {
    const comparison = node.name === 'cutoff_min' ? '>=' : '<=';
    return { text: `(${operandText(operand)}) ${comparison} ${node.parameter}`, kind: 'calculation' };
  }
  return undefined;
}

function selectorTerm(query: string | undefined, seconds: number): Term | undefined {
  const text = query && shiftMetricAlertSource(query, seconds);
  return text ? { text, kind: 'selector' } : undefined;
}

function literal(term: Term) {
  return { kind: 'number', value: Number(term.text) } as const;
}

function binary(
  node: Extract<QueryFormulaNode, { kind: 'binary' }>,
  sources: Map<string, string>,
  seconds: number
): Term | undefined {
  const left = translate(node.left, sources, seconds);
  const right = translate(node.right, sources, seconds);
  if (!left || !right) return undefined;
  if (left.kind === 'number' && right.kind === 'number')
    return constant({ ...node, left: literal(left), right: literal(right) });
  if (node.operator === 'minimum' || node.operator === 'maximum') return extremum(node.operator, left, right);
  const operator = node.operator === 'pow' ? '^' : node.operator;
  if (!['+', '-', '*', '/', '^'].includes(operator)) return undefined;
  return { text: `(${operandText(left)}) ${operator} (${operandText(right)})`, kind: 'calculation' };
}

function extremum(operator: 'minimum' | 'maximum', left: Term, right: Term): Term | undefined {
  const scalar = left.kind === 'number' ? left : right;
  if (scalar.kind !== 'number') {
    const a = operandText(left);
    const b = operandText(right);
    if (2 * (a.length + b.length) >= PERIODIC_METRIC_EXPRESSION_LIMIT) return undefined;
    const cmp = operator === 'minimum' ? '<' : '>';
    // Keep one winner on ties and drop its metric name so a switch cannot split the group.
    return { text: `(((${a}) ${cmp}= (${b})) or ((${b}) ${cmp} (${a}))) * 1`, kind: 'calculation' };
  }
  const vector = scalar === left ? right : left;
  const clamp = operator === 'minimum' ? 'clamp_max' : 'clamp_min';
  return { text: `${clamp}(${operandText(vector)}, ${scalar.text})`, kind: 'calculation' };
}

function operandText(term: Term) {
  return term.kind === 'number' ? term.text : finiteMetricVector(term.text);
}

function constant(node: QueryFormulaNode): Term | undefined {
  const number = evaluateQueryFormula(node, {});
  return number === null ? undefined : { text: String(number), kind: 'number' };
}
