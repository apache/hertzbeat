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
import { evaluateMetricExpression } from './metric-expression';
import { bindMetricRates } from './metric-rate-evaluation';
import { projectCalendarSegments } from './metric-calendar-projection';
import { moveMetricWindow, type CalendarBinding, type CalendarInput } from './metric-calendar-plan';
import type { MetricSourceResult } from './metric-composition';
import type { MetricEvaluationPlan } from './metric-comparison-plan';
import type { MetricFormulaNode } from './metric-formula';
import type { MetricQueryRow } from './metric-plan';
import { formulaTimeline, observationControl } from './metric-rate-control';
import { operandRefs } from './metric-series-functions';

type Inputs = { rows: MetricQueryRow[]; sources: MetricSourceResult[]; observations: MetricSourceResult[] };
const unavailable = (refId: string): MetricSourceResult => ({ refId, state: 'contract_error', series: [] });
function sourceByRef(sources: MetricSourceResult[], refId: string) {
  return sources.find(source => source.refId === refId) ?? unavailable(refId);
}

function historyInput(input: CalendarInput, sources: MetricSourceResult[], physical: boolean) {
  const parts = input.reads.map(read => ({
    range: read.range,
    seconds: -read.seconds,
    source: sourceByRef(sources, read.source)
  }));
  return projectCalendarSegments(input.refId, parts, [], physical);
}

function calendarOperand(ast: MetricFormulaNode, inputs: Inputs, physical: boolean): MetricSourceResult {
  const { sources, observations, rows } = inputs;
  if (ast.kind === 'ref') return sourceByRef(physical ? observations : sources, ast.name);
  const refs = operandRefs(ast);
  const input =
    physical && refs.length === 1 && !formulaTimeline(ast)
      ? observations.find(item => item.refId === refs[0])
      : undefined;
  if (input) {
    const series: MetricSourceResult['series'] = [];
    for (const stream of input.series) {
      const result = evaluateMetricExpression('calendar', ast, [{ ...input, series: [stream] }], rows);
      if (result.state === 'unavailable') return unavailable(input.refId);
      series.push(...result.series.map(item => ({ ...item, streamId: stream.streamId })));
    }
    return { ...input, series };
  }
  const bound = bindMetricRates(ast, rows, sources, observations, physical ? 'grouped' : undefined);
  if (bound.reason) return unavailable('calendar');
  const result = evaluateMetricExpression('calendar', bound.ast, bound.sources, bound.rows);
  return {
    refId: 'calendar',
    state: result.state === 'unavailable' ? 'contract_error' : result.state,
    series: result.series,
    provenance: { datasource: null, queryMode: 'formula' }
  };
}

function supportedTimes(binding: CalendarBinding, inputs: Inputs) {
  const times = new Set<number>();
  for (const read of binding.reads) {
    const matching = [sourceByRef(inputs.sources, read.source), sourceByRef(inputs.observations, read.source)];
    for (const series of matching.flatMap(source => source.series)) {
      for (const [raw] of series.points) {
        const time = Number(raw);
        if (time >= read.range.from && time <= read.range.to) times.add(time);
      }
    }
  }
  return times;
}

function projectBinding(binding: CalendarBinding, inputs: Inputs, physical: boolean) {
  const ast = binding.ast;
  const direct = ast.kind === 'ref' && binding.inputs.find(item => item.refId === ast.name);
  if (direct) {
    const index = physical ? inputs.observations : inputs.sources;
    const parts = direct.reads.map((read, i) => ({
      range: read.range,
      seconds: -binding.parts[i]!.parentSeconds,
      source: sourceByRef(index, read.source)
    }));
    return projectCalendarSegments(binding.refId, parts, binding.gaps, physical);
  }
  const names = new Set([...operandRefs(binding.ast), ...binding.inputs.map(input => input.refId)]);
  const local = { ...inputs, sources: inputs.sources.filter(source => names.has(source.refId)) };
  const historical = calendarOperand(binding.ast, local, physical);
  const times = supportedTimes(binding, inputs);
  const parts = binding.parts.map(({ range, seconds, parentSeconds }) => ({
    range: moveMetricWindow(range, -seconds),
    seconds: seconds - parentSeconds,
    source: historical,
    includes: (time: number) => times.has(time + seconds * 1000)
  }));
  return projectCalendarSegments(binding.refId, parts, binding.gaps, physical);
}

/** Materialize inner calendar expressions before mapping their results to the enclosing timeline. */
export function materializeCalendarInputs(
  plan: MetricEvaluationPlan & { calendars: CalendarBinding[] },
  sources: MetricSourceResult[],
  observations: MetricSourceResult[],
  needed: Set<string>
) {
  const inputs = { rows: plan.queries, sources, observations };
  const physical = (refId: string) =>
    needed.has(refId) && plan.queries.some(row => row.refId === refId && observationControl(row));
  for (const binding of plan.calendars) {
    for (const input of binding.inputs) {
      if (binding.ast.kind === 'ref' && binding.ast.name === input.refId) continue;
      sources.push(historyInput(input, sources, false));
      if (physical(input.refId)) observations.push(historyInput(input, observations, true));
    }
    sources.push(projectBinding(binding, inputs, false));
    if (physical(binding.refId)) observations.push(projectBinding(binding, inputs, true));
  }
}
