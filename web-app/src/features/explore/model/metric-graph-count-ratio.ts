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
  metricTemporalControl,
  type MetricComposition,
  type MetricSeries
} from '@/platform/perses';
import { metricTypeControl } from '@/shared/query-context/metric-type-modifier';
import type { QueryFormulaNode } from '@/shared/query-context/query-formula';
import type { IncidentRead, MetricFrame } from './explore-signal-contract';
import { canonicalIncidentJson } from './metric-incident';
import { modifiedFormulaRead, scalarRead, type GraphReadScope } from './metric-graph-read';

const countControl = metricTypeControl('as_count');

function countOperand(node: QueryFormulaNode, plan: MetricComposition['plan'], scope: GraphReadScope) {
  if (node.kind !== 'typeModifier' || node.modifier !== 'as_count' || node.operand.kind !== 'ref') return undefined;
  const ref = node.operand.name;
  const row = plan.queries.find(r => r.refId === ref);
  if (!row) return undefined;
  const control = metricTemporalControl({ ...row, typeModifier: 'as_count' });
  const offset = row.timeShiftSeconds ?? 0;
  if (control !== countControl) return undefined;
  const read = modifiedFormulaRead(row, 'type-modifier', control, scope, offset);
  if (!read || !completeCountRead(read)) return undefined;
  const metric = row.metric.trim();
  const units = new Set(read.frames.map(frame => countUnit(frame, metric)));
  const unit = units.size === 1 ? [...units][0] : undefined;
  return unit === undefined ? undefined : { read, metric, offset, unit };
}

function completeCountRead({ datasource, params, frames }: IncidentRead) {
  const cap = HERTZBEAT_QUERY_LIMITS.metricSeries;
  if (
    datasource !== 'greptime-sql' ||
    params.limit !== undefined ||
    (params.aggregation ?? 'sum') !== 'sum' ||
    params.groupBy?.split(',').some(key => key.trim() === '__name__') ||
    !frames.length ||
    frames.length > cap
  )
    return false;
  const groups = new Set(frames.map(frame => canonicalIncidentJson(frame.schema?.labels)));
  if (groups.size !== frames.length) return false;
  // Native as_count rejects physical stream 33 before grouping. At the cap, require its measured frame evidence.
  return (
    frames.length < cap ||
    frames.every(({ schema }) => {
      const observed = Number(schema?.meta?.lastMeasurementAt);
      return Number.isSafeInteger(observed) && observed >= Number(params.start) && observed <= Number(params.end);
    })
  );
}

function countUnit(frame: MetricFrame, metric: string) {
  if (!frame.schema?.labels || !frame.data?.length) return undefined;
  const fields = frame.schema.fields;
  if (
    fields?.length !== 2 ||
    fields[0]?.type !== 'time' ||
    fields[1]?.type !== 'number' ||
    fields[1].name !== metric.replace(/_+/gu, '_')
  )
    return undefined;
  return fields[1].unit;
}

function sameCountScope(left: Record<string, string>, right: Record<string, string>) {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  keys.delete('query');
  keys.delete('filter');
  return [...keys].every(key => left[key] === right[key]);
}

export function measuredCountRatio(
  ast: Extract<QueryFormulaNode, { kind: 'binary' }>,
  composition: MetricComposition,
  series: MetricSeries[],
  scope: GraphReadScope,
  step: number
) {
  const left = countOperand(ast.left, composition.plan, scope);
  const right = countOperand(ast.right, composition.plan, scope);
  if (
    !left ||
    !right ||
    left.offset !== right.offset ||
    left.unit !== right.unit ||
    !sameCountScope(left.read.params, right.read.params)
  )
    return undefined;
  const params = right.read.params;
  const base = scalarRead(series, { ...left.read.params, query: left.metric, step: String(step) }, left.offset);
  if (!base) return undefined;
  return {
    provider: left.read.datasource,
    windowRead: {
      ...base,
      sourceUnit: left.unit ?? undefined,
      countRatioDenominator: { query: right.metric, ...(params.filter && { filter: params.filter }) }
    }
  };
}
