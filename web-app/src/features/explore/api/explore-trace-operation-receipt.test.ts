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
import { describe, expect, it } from 'vitest';
import { buildTraceOperationRequest } from './explore-trace-operation-request';
import { parseTraceOperationReceipt } from './explore-trace-operation-receipt';
import { TRACE_OPERATION_EMPTY, encodeTraceOperation } from '../model/explore-trace-operation';
import { operationIdentity } from './explore-trace-operation-schema';
const query = {
  signal: 'traces' as const,
  timeRange: 'last-30m' as const,
  traceOperation: TRACE_OPERATION_EMPTY,
  start: 1000,
  end: 2000
};
function fixture() {
  const request = {
    ...buildTraceOperationRequest(
      query,
      { from: 1000, to: 2000 },
      { kind: 'facets', population: 'matched_spans', field: 'operationName' }
    ),
    requestId: 'test-1'
  };
  const coverage = { mode: 'bounded' as const, rowLimit: 1500, scannedRows: 2, truncated: false };
  const effectiveScope = {
    workspaceId: 'w',
    entityId: null,
    entityType: null,
    instance: null,
    collectorId: null,
    endpoint: null,
    entityResolved: false,
    identityValues: {},
    serviceName: null,
    serviceNamespace: null,
    environment: null,
    traceId: null,
    errorOnly: false,
    resourceIncludes: {},
    resourceExcludes: {},
    attributeIncludes: {},
    attributeExcludes: {},
    operationName: null,
    minDurationNanos: null,
    maxDurationNanos: null,
    spanScope: null,
    hideInternal: false
  };
  const applied = {
    operationIdentity,
    operationSet: null,
    stage: 'same-span-before-population',
    options: request.options,
    effectiveScope,
    window: request.window,
    population: request.population,
    coverage
  };
  const response = {
    contract: request.contract,
    requestId: request.requestId,
    shape: request.shape,
    applied,
    evidence: {
      state: 'ready',
      window: request.window,
      population: request.population,
      coverage,
      data: {
        field: 'operationName',
        totalCount: 2,
        missingCount: 0,
        membership: 'single',
        values: [{ value: ' A ', count: 2, errorCount: 0 }],
        truncated: false
      }
    }
  };
  return { request, response };
}
describe('Complete physical operation receipt', () => {
  it('accepts a complete executed no-set receipt', () => {
    const { request, response } = fixture();
    expect(parseTraceOperationReceipt(response, request, 'w')).toEqual(response);
  });
  it('requires the explicit nullable span scope and rejects an absent field or unexpected all value', () => {
    const { request, response } = fixture();
    const missing = structuredClone(response);
    Reflect.deleteProperty(missing.applied.effectiveScope, 'spanScope');
    expect(() => parseTraceOperationReceipt(missing, request, 'w')).toThrow();
    const unexpected = structuredClone(response);
    Object.assign(unexpected.applied.effectiveScope, { spanScope: 'all' });
    expect(() => parseTraceOperationReceipt(unexpected, request, 'w')).toThrow();
  });
  it.each([
    'contract',
    'requestId',
    'shape',
    'applied.operationIdentity.source',
    'applied.operationIdentity.caseSensitive',
    'applied.stage',
    'applied.options.field',
    'applied.effectiveScope.workspaceId',
    'applied.effectiveScope.entityId',
    'applied.effectiveScope.entityType',
    'applied.effectiveScope.instance',
    'applied.effectiveScope.collectorId',
    'applied.effectiveScope.endpoint',
    'applied.effectiveScope.serviceName',
    'applied.effectiveScope.environment',
    'applied.effectiveScope.operationName',
    'applied.effectiveScope.hideInternal',
    'applied.effectiveScope.resourceIncludes',
    'applied.effectiveScope.resourceExcludes',
    'applied.effectiveScope.attributeIncludes',
    'applied.effectiveScope.attributeExcludes',
    'applied.window.end',
    'applied.population',
    'applied.coverage.rowLimit',
    'evidence.coverage.scannedRows',
    'evidence.window.endExclusive',
    'evidence.data'
  ])('fails closed for missing or altered %s', path => {
    for (const remove of [false, true]) {
      const { request, response } = fixture();
      const raw = structuredClone(response) as unknown as Record<string, unknown>;
      const parts = path.split('.');
      let target = raw;
      for (const key of parts.slice(0, -1)) target = target[key] as Record<string, unknown>;
      if (remove) delete target[parts.at(-1)!];
      else target[parts.at(-1)!] = target[parts.at(-1)!] === null ? 'tampered' : null;
      expect(() => parseTraceOperationReceipt(raw, request, 'w')).toThrow();
    }
  });
  it('keeps physical identity and raw DSL as independent predicates', () => {
    const encoded = encodeTraceOperation({
      contract: 'trace-operation-set/v1',
      operationSet: { match: 'include', values: [' A ', 'a\\b', '__hz_exists__'] }
    });
    const request = buildTraceOperationRequest(
      {
        ...query,
        traceOperation: encoded,
        attributeFilter: 'span.name=B',
        query: 'legacy',
        instance: 'i',
        endpoint: '/a'
      },
      { from: 1000, to: 2000 },
      { kind: 'list', population: 'matched_traces' }
    );
    expect(request.operationSet?.values).toEqual([' A ', 'a\\b', '__hz_exists__']);
    expect(request.scope.attributeFilter).toBe('span.name=B');
    expect(request.scope.operationName).toBe('legacy');
    expect(request.scope.instance).toBe('i');
  });
  it('accepts unavailable only without success/data/coverage', () => {
    const { request, response } = fixture();
    const raw = {
      ...response,
      applied: null,
      evidence: { ...response.evidence, state: 'unavailable', coverage: null, data: null }
    };
    expect(parseTraceOperationReceipt(raw, request, 'w').applied).toBeNull();
    expect(() => parseTraceOperationReceipt({ ...raw, applied: response.applied }, request, 'w')).toThrow();
  });
  it('requires exact selection with missing semantics', () => {
    const { request, response } = fixture();
    request.operationSet = { match: 'exclude', values: [' A '] };
    const selected = {
      ...response,
      applied: {
        ...response.applied,
        operationSet: { ...operationIdentity, ...request.operationSet, missingMatches: true }
      }
    };
    expect(parseTraceOperationReceipt(selected, request, 'w')).toBeDefined();
    selected.applied.operationSet.values = ['A'];
    expect(() => parseTraceOperationReceipt(selected, request, 'w')).toThrow();
  });
});
