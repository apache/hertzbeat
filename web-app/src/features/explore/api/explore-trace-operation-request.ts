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
import type { TraceAnalyticsRequest } from '@/platform/perses';
import { exploreHandoffState, traceListId, type TraceExploreQuery } from '../model/explore-query';
import { readTraceView } from '../model/explore-trace-view';
import { parseTraceOperation, TRACE_OPERATION_CONTRACT } from '../model/explore-trace-operation';
import { ExploreSignalContractError } from '../model/explore-signal-contract';
export type OperationShape = TraceAnalyticsRequest | { kind: 'list'; population: 'matched_traces' };
const optional = (value: string | undefined) => value?.trim() || null;
function operationScope(query: TraceExploreQuery) {
  return {
    entityId: query.entityId === undefined ? null : Number(query.entityId),
    entityType: null,
    traceId: optional(traceListId(query)),
    spanId: optional(query.spanId),
    errorOnly: query.errorOnly === true,
    serviceName: optional(query.serviceName),
    serviceNamespace: optional(query.serviceNamespace),
    environment: optional(query.environment),
    collectorId: optional(query.collectorId),
    instance: optional(query.instance),
    endpoint: optional(query.endpoint),
    resourceFilter: optional(query.resourceFilter),
    attributeFilter: optional(query.attributeFilter),
    operationName: optional(query.query),
    minDurationMs: query.minDurationMs ?? null,
    maxDurationMs: query.maxDurationMs ?? null,
    spanScope: query.spanScope ?? null,
    hideInternal: query.hideInternal === true
  };
}
function operationOptions(query: TraceExploreQuery, shape: OperationShape) {
  if (shape.kind === 'list' || shape.kind === 'spans') {
    const pageSize = shape.kind === 'spans' ? (readTraceView(query.traceView)?.spanPageSize ?? 20) : 20;
    return { pageIndex: query.pageIndex ?? 0, pageSize, sort: query.sort ?? 'newest' };
  }
  if (shape.kind === 'histogram') return { bucketCount: 30 };
  return {
    field: shape.field,
    limit: 20,
    ...(shape.kind === 'groups' ? { orderBy: shape.orderBy ?? 'count-desc' } : {})
  };
}
export function buildTraceOperationRequest(query: TraceExploreQuery, window: ExactTimeWindow, shape: OperationShape) {
  const operation = parseTraceOperation(query.traceOperation);
  if (!operation || exploreHandoffState(query) === 'invalid')
    throw new ExploreSignalContractError('Invalid physical operation identity or scope');
  const request = {
    ...(query.source ? { source: query.source } : {}),
    contract: TRACE_OPERATION_CONTRACT,
    shape: shape.kind,
    population: shape.population,
    window: { start: window.from, end: window.to, endExclusive: query.endExclusive === true },
    scope: operationScope(query),
    operationSet: operation.operationSet,
    options: operationOptions(query, shape) as {
      field?: string;
      limit?: number;
      bucketCount?: number;
      pageIndex?: number;
      pageSize?: number;
      sort?: string;
      orderBy?: string;
    }
  };
  if (new TextEncoder().encode(JSON.stringify({ ...request, requestId: 'x'.repeat(128) })).length > 65536)
    throw new ExploreSignalContractError('Physical operation request budget exceeded');
  return request;
}
export type TraceOperationRequest = ReturnType<typeof buildTraceOperationRequest>;
export const TRACE_OPERATION_QUERY_PATH = '/api/traces/query-v2';

export function serializeTraceOperationRequest(request: TraceOperationRequest & { requestId: string }) {
  const { operationSet, ...rest } = request;
  delete rest.source;
  return {
    ...rest,
    scope: Object.fromEntries(Object.entries(request.scope).filter(([, value]) => value !== null)),
    ...(operationSet === null ? {} : { operationSet })
  };
}
