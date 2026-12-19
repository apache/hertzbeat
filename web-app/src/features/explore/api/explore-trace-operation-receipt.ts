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
import type { TraceOperationEntityResolution } from './explore-trace-operation-entity';
import type { TraceOperationRequest } from './explore-trace-operation-request';
import {
  traceOperationReceiptSchema,
  operationIdentity,
  type TraceOperationReceipt
} from './explore-trace-operation-schema';
import { traceEffectiveFilters } from '../model/explore-trace-effective-filters';
import { TraceOperationIncompatibleError } from '../model/explore-trace-operation-error';
function equalReceiptValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => equalReceiptValue(v, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const x = a as Record<string, unknown>,
      y = b as Record<string, unknown>;
    return (
      Object.keys(x).length === Object.keys(y).length &&
      Object.keys(x).every(k => k in y && equalReceiptValue(x[k], y[k]))
    );
  }
  return a === b;
}
export function parseTraceOperationReceipt(
  raw: unknown,
  request: TraceOperationRequest & { requestId: string },
  workspaceId: string,
  entity: TraceOperationEntityResolution = { resolved: false, identityValues: {}, serviceFallback: null }
) {
  const parsed = traceOperationReceiptSchema.safeParse(raw);
  if (!parsed.success) throw incompatible();
  const result = parsed.data,
    applied = result.applied,
    evidence = result.evidence;
  if (
    result.requestId !== request.requestId ||
    result.shape !== request.shape ||
    !equalReceiptValue(evidence.window, request.window) ||
    evidence.population !== request.population
  )
    throw incompatible();
  if (evidence.state === 'unavailable') {
    if (applied !== null || evidence.coverage !== null || evidence.data !== null) throw incompatible();
    return result;
  }
  requireReadyReceipt(result, request);
  try {
    requireEffectiveScope(result.applied!.effectiveScope, request, workspaceId, entity);
  } catch {
    throw incompatible();
  }
  return result;
}
function requireReadyReceipt(result: TraceOperationReceipt, request: TraceOperationRequest) {
  const { applied, evidence } = result;
  if (!applied || evidence.data == null) throw incompatible();
  const expectedSet =
    request.operationSet === null
      ? null
      : { ...operationIdentity, ...request.operationSet, missingMatches: request.operationSet.match === 'exclude' };
  const pairs = [
    [applied.operationSet, expectedSet],
    [applied.options, request.options],
    [applied.window, request.window],
    [applied.population, request.population],
    [applied.coverage, evidence.coverage],
    [applied.coverage.rowLimit, request.scope.traceId ? 5000 : 1500]
  ];
  if (pairs.some(([actual, expected]) => !equalReceiptValue(actual, expected))) throw incompatible();
}
function fixedEffectiveScope(scope: TraceOperationRequest['scope'], workspaceId: string) {
  const norm = (value: string | null) => value?.trim() || null;
  return {
    workspaceId,
    entityId: scope.entityId,
    entityType: norm(scope.entityType),
    instance: norm(scope.instance),
    collectorId: norm(scope.collectorId),
    endpoint: norm(scope.endpoint),
    traceId: scope.traceId,
    spanId: scope.spanId ?? undefined,
    errorOnly: scope.errorOnly,
    operationName: scope.operationName,
    minDurationNanos: scope.minDurationMs === null ? null : scope.minDurationMs * 1e6,
    maxDurationNanos: scope.maxDurationMs === null ? null : scope.maxDurationMs * 1e6,
    spanScope: scope.spanScope,
    hideInternal: scope.hideInternal
  };
}
function requireEffectiveScope(
  actual: NonNullable<TraceOperationReceipt['applied']>['effectiveScope'],
  request: TraceOperationRequest,
  workspaceId: string,
  entity: TraceOperationEntityResolution
) {
  const scope = request.scope;
  const expected = fixedEffectiveScope(scope, workspaceId);
  if (Object.entries(expected).some(([key, value]) => !equalReceiptValue(actual[key as keyof typeof actual], value)))
    throw incompatible();
  requireCanonicalScope(actual, scope, entity);
  requirePredicateMaps(actual, scope);
}
function requireCanonicalScope(
  actual: NonNullable<TraceOperationReceipt['applied']>['effectiveScope'],
  scope: TraceOperationRequest['scope'],
  entity: TraceOperationEntityResolution
) {
  if (actual.entityResolved !== entity.resolved || !equalReceiptValue(actual.identityValues, entity.identityValues))
    throw incompatible();
  if (!scope.entityId && (actual.entityResolved || Object.keys(actual.identityValues).length)) throw incompatible();
  if (!actual.entityResolved && Object.keys(actual.identityValues).length) throw incompatible();
  requireCanonicalServices(actual, scope, entity);
}
function requireCanonicalServices(
  actual: NonNullable<TraceOperationReceipt['applied']>['effectiveScope'],
  scope: TraceOperationRequest['scope'],
  entity: TraceOperationEntityResolution
) {
  for (const [field, key] of [
    ['serviceName', 'service.name'],
    ['serviceNamespace', 'service.namespace'],
    ['environment', 'deployment.environment.name']
  ] as const) {
    const canonical = entity.identityValues[key]?.[0];
    const expected = canonical ?? scope[field] ?? (field === 'serviceName' ? entity.serviceFallback : null);
    if (actual[field] !== expected) throw incompatible();
  }
}
function requirePredicateMaps(
  actual: NonNullable<TraceOperationReceipt['applied']>['effectiveScope'],
  scope: TraceOperationRequest['scope']
) {
  let resource = scope.resourceFilter ?? '',
    attribute = scope.attributeFilter ?? '';
  const append = (raw: string, key: string, value: string | null) =>
    value?.trim() ? `${raw}${raw ? ' and ' : ''}${key}="${value.trim()}"` : raw;
  if (!resource.includes('hertzbeat.entity_type'))
    resource = append(resource, 'hertzbeat.entity_type', scope.entityType);
  resource = append(resource, 'hertzbeat.collector.id', scope.collectorId);
  resource = append(resource, 'service.instance.id', scope.instance);
  attribute = append(attribute, 'http.route', scope.endpoint);
  const resources = traceEffectiveFilters(resource),
    attributes = traceEffectiveFilters(attribute);
  for (const key of [
    'hertzbeat.entity_id',
    'hertzbeat.entity_type',
    'service.name',
    'service.namespace',
    'deployment.environment.name'
  ]) {
    if (key in actual.identityValues) {
      delete resources.include[key];
      delete resources.exclude[key];
    }
  }
  if (
    !equalReceiptValue(actual.resourceIncludes, resources.include) ||
    !equalReceiptValue(actual.resourceExcludes, resources.exclude) ||
    !equalReceiptValue(actual.attributeIncludes, attributes.include) ||
    !equalReceiptValue(actual.attributeExcludes, attributes.exclude)
  )
    throw incompatible();
}
export function incompatible() {
  return new TraceOperationIncompatibleError();
}
