/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricFormulaNode } from './metric-formula';
import { metricSourceInputs } from './metric-interpolation-plan';
import type { MetricPlan, MetricQueryRow } from './metric-plan';
import {
  calendarParts,
  type CalendarBinding,
  type CalendarInput,
  type CalendarPart,
  type CalendarRead
} from './metric-calendar-plan';
import { metricCalendarClock } from './metric-calendar-clock';
import { operandRefs } from './metric-series-functions';
import { calendarRangeMs } from '@/shared/time/metric-calendar-range';

export type MetricEvaluationPlan = {
  version: MetricPlan['version'];
  window?: ExactTimeWindow | undefined;
  queries: MetricQueryRow[];
  formulas: Array<MetricPlan['formulas'][number] & { ast?: MetricFormulaNode }>;
};
type Domain = {
  parts: CalendarPart[];
  inputs: Map<string, CalendarInput>;
  reads: CalendarRead[];
  comparisons: Map<string, MetricFormulaNode>;
};
const reference = (name: string): MetricFormulaNode => ({ kind: 'ref', name });

function resultRow(node: MetricFormulaNode, rows: Map<string, MetricQueryRow>): MetricQueryRow | undefined {
  if (node.kind === 'ref') return rows.get(node.name);
  if (node.kind === 'number') return undefined;
  if (node.kind === 'binary') return resultRow(node.left, rows) ?? resultRow(node.right, rows);
  const row = resultRow(node.operand, rows);
  if (!row || node.kind !== 'series' || (node.name !== 'dt' && !node.name.startsWith('count_'))) return row;
  const plan = row.rollupPlan;
  return {
    ...row,
    groupBy: '',
    ...(plan?.layers && { rollupPlan: { ...plan, layers: plan.layers.filter(layer => layer.kind === 'time') } })
  };
}

function supportedCalendarWindow(range: ExactTimeWindow | undefined): range is ExactTimeWindow {
  return (
    !!range &&
    Number.isSafeInteger(range.from) &&
    Number.isSafeInteger(range.to) &&
    range.from >= 0 &&
    range.from <= range.to &&
    range.to - range.from <= calendarRangeMs &&
    Number.isFinite(new Date(range.to).getTime())
  );
}

/** One request can share physical reads while evaluating each calendar operand on its own historical timeline. */
class ComparisonPlanner {
  readonly batches: Map<string, Map<number, MetricQueryRow>>;
  readonly rows: Map<string, MetricQueryRow>;
  readonly regions = new Map<string, ExactTimeWindow[]>();
  readonly calendars: CalendarBinding[] = [];
  private readonly clocks = new Map<string, ReturnType<typeof metricCalendarClock>>();
  private readonly comparisons = new Map<string, MetricFormulaNode>();
  private nextId = 0;

  constructor(
    private readonly plan: MetricPlan,
    private readonly window?: ExactTimeWindow
  ) {
    this.batches = new Map(plan.queries.map(row => [row.refId, new Map([[0, row]])]));
    this.rows = new Map(plan.queries.map(row => [row.refId, row]));
  }
  bind(node: MetricFormulaNode, seconds: number, domain?: Domain): MetricFormulaNode {
    if (node.kind === 'calendar') return this.calendarRef(node, seconds, domain);
    if (node.kind === 'shift') return this.bind(node.operand, seconds + node.seconds, domain);
    if (node.kind === 'ref') return this.bindSource(node.name, seconds, domain);
    if (node.kind === 'binary')
      return { ...node, left: this.bind(node.left, seconds, domain), right: this.bind(node.right, seconds, domain) };
    return 'operand' in node ? { ...node, operand: this.bind(node.operand, seconds, domain) } : node;
  }
  private privateRow(base: MetricQueryRow | undefined, seconds = 0) {
    const refId = '@calendar' + this.nextId++;
    this.rows.set(refId, {
      ...base,
      metric: base?.metric ?? '',
      refId,
      timeShiftSeconds: seconds + (base?.timeShiftSeconds ?? 0)
    });
    return refId;
  }
  private sourceRef(name: string, elapsed: number, ranges: ExactTimeWindow[]) {
    const batch = this.batches.get(name);
    const base = batch?.get(0);
    if (!batch || !base) throw new Error('Unknown metric comparison source');
    if (!elapsed) return name;
    const refId = name + '@' + elapsed;
    if (!batch.has(elapsed)) {
      const row = { ...base, refId, timeShiftSeconds: (base.timeShiftSeconds ?? 0) + elapsed };
      batch.set(elapsed, row);
      this.rows.set(refId, row);
    }
    this.regions.set(refId, [...(this.regions.get(refId) ?? []), ...ranges]);
    return refId;
  }
  private bindSource(name: string, seconds: number, domain?: Domain) {
    if (!domain) return reference(this.sourceRef(name, seconds, this.window ? [this.window] : []));
    const key = name + '@' + seconds;
    let input = domain.inputs.get(key);
    if (!input) {
      const reads = domain.parts.map(part => ({
        ...part,
        source: this.sourceRef(name, seconds + part.seconds, [part.range])
      }));
      input = { refId: this.privateRow(this.rows.get(name), seconds), reads };
      domain.inputs.set(key, input);
      domain.reads.push(...reads);
    }
    return reference(input.refId);
  }
  private calendarRef(node: Extract<MetricFormulaNode, { kind: 'calendar' }>, seconds: number, parent?: Domain) {
    const cache = parent?.comparisons ?? this.comparisons;
    const key = JSON.stringify([seconds, node]);
    let ref = cache.get(key);
    if (!ref) {
      ref = this.bindCalendar(node, seconds, parent);
      cache.set(key, ref);
    }
    return ref;
  }
  private bindCalendar(node: Extract<MetricFormulaNode, { kind: 'calendar' }>, seconds: number, parent?: Domain) {
    const range = this.window;
    if (!supportedCalendarWindow(range)) throw new Error('Calendar comparison requires a supported time window');
    const zone = node.shift.timeZone;
    const clock = this.clocks.get(zone) ?? metricCalendarClock(zone);
    this.clocks.set(zone, clock);
    const { parts, gaps } = calendarParts(parent?.parts ?? [{ range, seconds: 0 }], seconds, node.shift, clock);
    const delta = parts[0] && parts[0].seconds - parts[0].parentSeconds;
    if (delta !== undefined && !gaps.length && parts.every(part => part.seconds - part.parentSeconds === delta))
      return this.bind(node.operand, delta, parent);
    const domain: Domain = { parts, inputs: new Map(), reads: [], comparisons: new Map() };
    const ast = this.bind(node.operand, 0, domain);
    // Constants use real source timestamps too.
    if (!operandRefs(ast).length && this.plan.queries[0]) this.bindSource(this.plan.queries[0].refId, 0, domain);
    const refId = this.privateRow(resultRow(ast, this.rows));
    this.calendars.push({ refId, ast, parts, gaps, inputs: [...domain.inputs.values()], reads: domain.reads });
    parent?.reads.push(...domain.reads);
    return reference(refId);
  }
}

export function prepareMetricComparisons(plan: MetricPlan, window?: ExactTimeWindow) {
  const inputs = metricSourceInputs(plan);
  const planner = new ComparisonPlanner({ ...plan, queries: inputs.queries }, window);
  const formulas = inputs.formulas.map(formula => ({
    ...formula,
    ast: planner.bind(formula.ast, 0)
  }));
  return {
    version: plan.version,
    window,
    sourceBatches: plan.queries.map(row =>
      [row.refId, ...(inputs.bySource.get(row.refId) ?? [])].flatMap(ref => [...planner.batches.get(ref)!.values()])
    ),
    queries: [...planner.rows.values()],
    formulas,
    calendars: planner.calendars,
    regions: planner.regions
  };
}
