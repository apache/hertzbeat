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

import { interpolationExpression, type MetricInterpolation } from './metric-interpolation-function';
import { metricTypeExpression, type MetricTypeModifier } from './metric-type-modifier';
import { parseMetricForecast, type MetricForecast } from './metric-forecast-function';
import { parseMetricAnomalies, type MetricAnomalies } from './metric-anomaly-function';
import { parseMetricOutliers, type MetricOutliers } from './metric-outlier-function';
import { parseMetricRank, type MetricRank } from './metric-rank-function';
import { isMetricScalar, metricScalarValue, type MetricScalarCall } from './metric-scalar-function';
import { isMetricSeriesFunction, type MetricSeriesFunction } from './metric-series-function';
import { elapsedMetricShifts, isElapsedMetricShift } from './metric-time-function';
import { readMetricCalendarShift, type MetricCalendarShift } from './metric-calendar-shift';

export type QueryFormulaNode =
  | { kind: 'number'; value: number }
  | { kind: 'ref'; name: string }
  | { kind: 'function'; name: 'abs' | 'log2' | 'log10'; operand: QueryFormulaNode }
  | { kind: 'series'; name: MetricSeriesFunction; operand: QueryFormulaNode }
  | { kind: 'interpolation'; interpolation: MetricInterpolation; operand: QueryFormulaNode }
  | { kind: 'typeModifier'; modifier: MetricTypeModifier; operand: QueryFormulaNode }
  | { kind: 'forecast'; forecast: MetricForecast; operand: QueryFormulaNode }
  | { kind: 'anomalies'; anomalies: MetricAnomalies; operand: QueryFormulaNode }
  | { kind: 'outliers'; outliers: MetricOutliers; operand: QueryFormulaNode }
  | { kind: 'rank'; rank: MetricRank; operand: QueryFormulaNode }
  | { kind: 'shift'; seconds: number; operand: QueryFormulaNode }
  | { kind: 'calendar'; shift: MetricCalendarShift; operand: QueryFormulaNode }
  | ({ kind: 'scalar'; operand: QueryFormulaNode } & MetricScalarCall)
  | { kind: 'unary'; sign: '+' | '-'; operand: QueryFormulaNode }
  | { kind: 'binary'; operator: string; left: QueryFormulaNode; right: QueryFormulaNode };

export class QueryFormulaError extends Error {
  constructor(readonly position: number) {
    super(`Invalid query formula at position ${position + 1}`);
    this.name = 'QueryFormulaError';
  }
}

/** A bounded arithmetic grammar; source references are the only allowed identifiers. */
export function parseQueryFormula(expression: string, dialect: 'common' | 'metrics' = 'common') {
  if (!expression.trim() || expression.length > 256) throw new QueryFormulaError(0);
  if (dialect === 'metrics') {
    const special = metricSourceFormula(expression);
    if (special) return special;
  }
  const parser = new FormulaParser(expression, dialect);
  const ast = parser.expression();
  if (parser.peek() !== '') throw new QueryFormulaError(parser.position);
  return { ast, references: [...parser.references].sort() };
}

function metricSourceFormula(expression: string) {
  const ranked = parseMetricRank(expression);
  if (ranked) {
    const ast: QueryFormulaNode = { kind: 'rank', rank: ranked.rank, operand: { kind: 'ref', name: ranked.source } };
    return { ast, references: [ranked.source] };
  }
  const outlier = parseMetricOutliers(expression);
  if (outlier) {
    const ast: QueryFormulaNode = {
      kind: 'outliers',
      outliers: outlier.outliers,
      operand: { kind: 'ref', name: outlier.source }
    };
    return { ast, references: [outlier.source] };
  }
  const band = parseMetricAnomalies(expression);
  if (band) {
    const ast: QueryFormulaNode = {
      kind: 'anomalies',
      anomalies: band.anomalies,
      operand: { kind: 'ref', name: band.source }
    };
    return { ast, references: [band.source] };
  }
  const projection = parseMetricForecast(expression);
  if (projection) {
    const ast: QueryFormulaNode = {
      kind: 'forecast',
      forecast: projection.forecast,
      operand: { kind: 'ref', name: projection.source }
    };
    return { ast, references: [projection.source] };
  }
}

class FormulaParser {
  position = 0;
  references = new Set<string>();
  private depth = 0;
  constructor(
    private readonly text: string,
    private readonly dialect: 'common' | 'metrics'
  ) {}
  peek() {
    while (/\s/u.test(this.text[this.position] ?? '') && this.position < this.text.length) this.position++;
    return this.text[this.position] ?? '';
  }
  expression(minimum = 0): QueryFormulaNode {
    if (++this.depth > 24) throw new QueryFormulaError(this.position);
    let left = this.atom();
    while (this.peek()) {
      const operator = this.peek();
      const precedence = operator === '+' || operator === '-' ? 1 : operator === '*' || operator === '/' ? 2 : 0;
      if (!precedence || precedence <= minimum) break;
      this.position++;
      left = { kind: 'binary', operator, left, right: this.expression(precedence) };
    }
    this.depth--;
    return left;
  }
  private atom(): QueryFormulaNode {
    const token = this.peek();
    if (token === '+' || token === '-') {
      this.position++;
      return { kind: 'unary', sign: token, operand: this.expression(3) };
    }
    if (token === '(') {
      this.position++;
      const value = this.expression();
      this.expect(')');
      return value;
    }
    if (/[.\d]/u.test(token)) return { kind: 'number', value: this.number() };
    const input = this.dialect === 'metrics' && interpolationExpression(this.text.slice(this.position));
    if (input) {
      this.position += input.length;
      this.references.add(input.name);
      return { kind: 'interpolation', interpolation: input.interpolation, operand: { kind: 'ref', name: input.name } };
    }
    const typed = this.dialect === 'metrics' && metricTypeExpression(this.text.slice(this.position));
    if (!typed) return this.identifier();
    this.position += typed.length;
    this.references.add(typed.source);
    return { kind: 'typeModifier', modifier: typed.modifier, operand: { kind: 'ref', name: typed.source } };
  }
  private number(integer = false) {
    const token = /^(?:\d+(?:\.\d*)?|\.\d+)/u.exec(this.text.slice(this.position))?.[0];
    const value = Number(token);
    if (!token || !Number.isFinite(value)) throw new QueryFormulaError(this.position);
    if (integer && (!Number.isSafeInteger(value) || /\.\d*[1-9]/u.test(token)))
      throw new QueryFormulaError(this.position);
    this.position += token.length;
    return value;
  }
  private parameter(integer: boolean) {
    const sign = this.peek();
    if (sign === '-' || sign === '+') this.position++;
    this.peek();
    return (sign === '-' ? -1 : 1) * this.number(integer);
  }
  private identifier(): QueryFormulaNode {
    const name = /^[a-z][a-z0-9_]*/u.exec(this.text.slice(this.position))?.[0];
    if (!name) throw new QueryFormulaError(this.position);
    this.position += name.length;
    if (name.length === 1) {
      this.references.add(name);
      return { kind: 'ref', name };
    }
    return this.functionCall(name);
  }
  private functionCall(name: string): QueryFormulaNode {
    this.expect('(');
    const operand = this.expression();
    if (this.dialect === 'metrics') {
      if (name === 'calendar_shift') return this.calendarShift(operand);
      if (isElapsedMetricShift(name)) return this.elapsedShift(name, operand);
      if (isMetricScalar(name)) return this.scalarCall(name, operand);
      if (isMetricSeriesFunction(name)) {
        this.expect(')');
        return { kind: 'series', name, operand };
      }
    }
    if (name === 'abs' || name === 'log2' || name === 'log10') {
      this.expect(')');
      return { kind: 'function', name, operand };
    }
    if (name !== 'minimum' && name !== 'maximum' && name !== 'pow') throw new QueryFormulaError(this.position);
    this.expect(',');
    const right = this.expression();
    this.expect(')');
    return { kind: 'binary', operator: name, left: operand, right };
  }
  private elapsedShift(name: keyof typeof elapsedMetricShifts, operand: QueryFormulaNode): QueryFormulaNode {
    let seconds: number = elapsedMetricShifts[name];
    if (name === 'timeshift') {
      this.expect(',');
      seconds = -this.parameter(true);
      if (seconds <= 0 || !Number.isSafeInteger(seconds * 1000)) throw new QueryFormulaError(this.position);
    }
    this.expect(')');
    return { kind: 'shift', seconds, operand };
  }
  private calendarShift(operand: QueryFormulaNode): QueryFormulaNode {
    const parsed = readMetricCalendarShift(this.text.slice(this.position));
    if (!parsed) throw new QueryFormulaError(this.position);
    this.position += parsed.length;
    return { kind: 'calendar', shift: parsed.shift, operand };
  }
  private scalarCall(name: MetricScalarCall['name'], operand: QueryFormulaNode): QueryFormulaNode {
    if (name === 'ceil' || name === 'floor') {
      this.expect(')');
      return { kind: 'scalar', name, operand };
    }
    let parameter = 0;
    if (name !== 'round' || this.peek() === ',') {
      this.expect(',');
      parameter = this.parameter(name === 'round');
    }
    this.expect(')');
    return { kind: 'scalar', name, operand, parameter };
  }
  private expect(token: string) {
    if (this.peek() !== token) throw new QueryFormulaError(this.position);
    this.position++;
  }
}

type SeriesStep = (node: Extract<QueryFormulaNode, { kind: 'series' }>, operand: number | null) => number | null;

export function evaluateQueryFormula(
  node: QueryFormulaNode,
  values: Record<string, number | null>,
  step?: SeriesStep
): number | null {
  const value = evaluate(node, values, step);
  return Number.isFinite(value) ? value : null;
}

// Within a formula, NaN denotes a reported or cutoff sample. Null denotes a missing operand or undefined arithmetic.
function evaluate(node: QueryFormulaNode, values: Record<string, number | null>, step?: SeriesStep): number | null {
  if (node.kind === 'number') return node.value;
  if (node.kind === 'ref') return referenceValue(node.name, values);
  if (node.kind === 'series') return step?.(node, evaluate(node.operand, values, step)) ?? null;
  if (node.kind === 'function' || node.kind === 'unary' || node.kind === 'scalar')
    return evaluateUnary(node, evaluate(node.operand, values, step));
  if (node.kind !== 'binary') return null; // Evaluated from a separate Metrics read.
  const left = evaluate(node.left, values, step);
  const right = evaluate(node.right, values, step);
  return evaluateBinary(node.operator, left, right);
}
function evaluateBinary(operator: string, left: number | null, right: number | null) {
  if (left === null || right === null || (operator === '/' && right === 0)) return null;
  if (Number.isNaN(left) || Number.isNaN(right)) return NaN;
  const value = binaryValue(operator, left, right);
  return Number.isFinite(value) ? value : null;
}
function referenceValue(name: string, values: Record<string, number | null>) {
  const value = Object.hasOwn(values, name) ? values[name] : null;
  return typeof value === 'number' && Math.abs(value) !== Infinity ? value : null;
}
function evaluateUnary(
  node: Extract<QueryFormulaNode, { kind: 'unary' | 'function' | 'scalar' }>,
  operand: number | null
) {
  if (operand === null) return null;
  if (node.kind === 'scalar') {
    const result = metricScalarValue(node, operand);
    if (result === 0) return 0;
    return Math.abs(result) === Infinity ? null : result;
  }
  if (Number.isNaN(operand)) return NaN;
  if (node.kind === 'unary') return node.sign === '-' ? -operand : operand;
  const value = unaryFunctionValue(node.name, operand);
  return Number.isFinite(value) ? value : null;
}

function binaryValue(operator: string, left: number, right: number) {
  switch (operator) {
    case '+':
      return left + right;
    case '-':
      return left - right;
    case '*':
      return left * right;
    case '/':
      return left / right;
    case 'pow':
      return Math.pow(left, right);
    case 'minimum':
      return Math.min(left, right);
    case 'maximum':
      return Math.max(left, right);
    default:
      return NaN;
  }
}

function unaryFunctionValue(name: 'abs' | 'log2' | 'log10', value: number) {
  switch (name) {
    case 'abs':
      return Math.abs(value);
    case 'log2':
      return Math.log2(value);
    case 'log10':
      return Math.log10(value);
  }
}
