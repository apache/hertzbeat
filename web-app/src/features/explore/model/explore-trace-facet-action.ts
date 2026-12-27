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
  TRACE_OPERATION_CONTRACT,
  encodeTraceOperation,
  parseTraceOperation,
  validOperationLiteral
} from './explore-trace-operation';
import type { TraceExploreQuery } from './explore-query';
import type { TraceFacetField } from './explore-trace-analytics';
import type { ExploreDraftFieldUpdate, TraceExploreSubmissionDraft } from './explore-submission-model';
import { parseLogFilterExpression, serializeLogFilterExpression } from './explore-log-filter-expression';
import { quoteTraceFacetValue, traceClauseValues } from './explore-trace-facet-values';
export type TraceFacetMode = 'include' | 'exclude';
type Draft = Pick<
  TraceExploreSubmissionDraft,
  'serviceName' | 'environment' | 'query' | 'resourceFilter' | 'attributeFilter' | 'traceOperation'
>;
const bindings = {
  serviceName: { filter: 'resourceFilter', key: 'service.name', fixed: 'serviceName' },
  operationName: { filter: 'attributeFilter', key: 'span.name', fixed: 'query' },
  environment: { filter: 'resourceFilter', key: 'deployment.environment.name', fixed: 'environment' }
} as const;
export function readTraceFacetGroup(draft: Draft, scope: TraceExploreQuery, field: TraceFacetField) {
  if (field === 'operationName' && scope.traceOperation !== undefined) return readTypedGroup(draft, scope);
  const binding = bindings[field],
    parsed = parseLogFilterExpression(draft[binding.filter]);
  const clause = parsed.valid ? parsed.clauses.find(item => item.field === binding.key) : undefined;
  const mode: TraceFacetMode = clause?.operator === '!=' || clause?.operator === 'NOT IN' ? 'exclude' : 'include';
  const state = groupLocked(draft, scope, field) ? 'locked' : safeGroup(parsed, field) ? 'ready' : 'raw';
  return { state, values: clause ? (traceClauseValues(clause) ?? []) : [], mode } as const;
}
function groupLocked(draft: Draft, scope: TraceExploreQuery, field: TraceFacetField) {
  const fixed = bindings[field].fixed;
  return Boolean(
    scope.traceStructure ||
    scope[fixed]?.trim() ||
    draft[fixed].trim() ||
    (scope.entityId?.trim() && field !== 'operationName')
  );
}
function safeGroup(parsed: ReturnType<typeof parseLogFilterExpression>, field: TraceFacetField) {
  if (!parsed.valid) return false;
  if (parsed.clauses.some(clause => traceClauseValues(clause) === undefined)) return false;
  if (field === 'operationName' && parsed.clauses.some(clause => ['span_name', 'spanName'].includes(clause.field)))
    return false;
  return parsed.clauses.every(
    clause => clause.field !== bindings[field].key || ['=', '!=', 'IN', 'NOT IN'].includes(clause.operator)
  );
}
export function traceFacetAction(
  draft: Draft,
  scope: TraceExploreQuery,
  field: TraceFacetField,
  value: string,
  mode: TraceFacetMode = readTraceFacetGroup(draft, scope, field).mode
): ExploreDraftFieldUpdate | undefined {
  const group = readTraceFacetGroup(draft, scope, field);
  if (
    group.state !== 'ready' ||
    !(field === 'operationName' && scope.traceOperation !== undefined
      ? validOperationLiteral(value)
      : quoteTraceFacetValue(value))
  )
    return undefined;
  const values = group.values.includes(value) ? group.values.filter(item => item !== value) : [...group.values, value];
  return updateGroup(draft, scope, field, values, mode);
}
export function traceFacetModeAction(
  draft: Draft,
  scope: TraceExploreQuery,
  field: TraceFacetField,
  mode: TraceFacetMode
): ExploreDraftFieldUpdate | undefined {
  const group = readTraceFacetGroup(draft, scope, field);
  return group.state === 'ready' && group.values.length
    ? updateGroup(draft, scope, field, group.values, mode)
    : undefined;
}
export function traceFacetClearAction(
  draft: Draft,
  scope: TraceExploreQuery,
  field: TraceFacetField
): ExploreDraftFieldUpdate | undefined {
  const group = readTraceFacetGroup(draft, scope, field);
  return group.state === 'ready' && group.values.length ? updateGroup(draft, scope, field, [], group.mode) : undefined;
}
function updateGroup(
  draft: Draft,
  scope: TraceExploreQuery,
  field: TraceFacetField,
  values: string[],
  mode: TraceFacetMode
): ExploreDraftFieldUpdate | undefined {
  if (field === 'operationName' && scope.traceOperation !== undefined) {
    try {
      return {
        field: 'traceOperation',
        value: encodeTraceOperation({
          contract: TRACE_OPERATION_CONTRACT,
          operationSet: values.length ? { match: mode, values } : null
        })
      };
    } catch {
      return undefined;
    }
  }
  const binding = bindings[field],
    parsed = parseLogFilterExpression(draft[binding.filter]);
  if (!parsed.valid) return undefined;
  const clauses = parsed.clauses.filter(clause => clause.field !== binding.key);
  if (values.length)
    clauses.push({
      field: binding.key,
      operator: mode === 'include' ? 'IN' : 'NOT IN',
      value: `(${values.map(quoteTraceFacetValue).join(', ')})`
    });
  const value = serializeLogFilterExpression(clauses);
  if (clauses.length && value === undefined) return undefined;
  return { field: binding.filter, value: value ?? '' };
}

function readTypedGroup(draft: Draft, scope: TraceExploreQuery) {
  const state = parseTraceOperation(draft.traceOperation);
  return {
    state: state && !scope.traceStructure ? ('ready' as const) : ('locked' as const),
    values: state?.operationSet?.values ?? [],
    mode: state?.operationSet?.match ?? 'include'
  };
}
