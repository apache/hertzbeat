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
import { parseTraceOperationEntity } from './explore-trace-operation-entity';
import { buildTraceOperationRequest } from './explore-trace-operation-request';
import { parseTraceOperationReceipt } from './explore-trace-operation-receipt';
import { operationIdentity } from './explore-trace-operation-schema';
import { TRACE_OPERATION_EMPTY } from '../model/explore-trace-operation';
describe('Independently resolved trace entity scope', () => {
  it('derives canonical identities with the backend relaxation and excludes runtime keys', () => {
    const raw = {
      entity: {
        entity: { id: 1, type: 'service', name: 'fallback' },
        identities: [
          { identityKey: 'service.name', identityValue: ' canonical ' },
          { identityKey: 'span.name', identityValue: 'raw' }
        ]
      }
    };
    expect(parseTraceOperationEntity(raw, 1)).toEqual({
      resolved: true,
      identityValues: { 'service.name': ['canonical'] },
      serviceFallback: 'fallback'
    });
    expect(() => parseTraceOperationEntity(raw, 2)).toThrow();
  });
  it('accepts the independently resolved override and rejects arbitrary receipt overrides', () => {
    const entity = parseTraceOperationEntity(
      {
        entity: {
          entity: { id: 1, type: 'service', name: 'fallback' },
          identities: [{ identityKey: 'service.name', identityValue: 'canonical' }]
        }
      },
      1
    );
    const request = {
      ...buildTraceOperationRequest(
        {
          signal: 'traces',
          timeRange: 'last-30m',
          entityId: '1',
          serviceName: 'requested',
          start: 1000,
          end: 2000,
          timeZone: 'UTC',
          traceOperation: TRACE_OPERATION_EMPTY,
          resourceFilter: 'service.name="requested"'
        },
        { from: 1000, to: 2000 },
        { kind: 'facets', population: 'matched_spans', field: 'operationName' }
      ),
      requestId: 'entity-test'
    };
    const coverage = { mode: 'bounded', rowLimit: 1500, scannedRows: 0, truncated: false };
    const effectiveScope = {
      workspaceId: 'w',
      entityId: 1,
      entityType: null,
      instance: null,
      collectorId: null,
      endpoint: null,
      entityResolved: true,
      identityValues: entity.identityValues,
      serviceName: 'canonical',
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
    const response = {
      contract: request.contract,
      requestId: request.requestId,
      shape: request.shape,
      applied: {
        operationIdentity,
        operationSet: null,
        stage: 'same-span-before-population',
        options: request.options,
        effectiveScope,
        window: request.window,
        population: request.population,
        coverage
      },
      evidence: { state: 'ready', window: request.window, population: request.population, coverage, data: {} }
    };
    expect(parseTraceOperationReceipt(response, request, 'w', entity)).toBeDefined();
    for (const field of ['service.name', 'hertzbeat.entity_id', 'span.name']) {
      const forged = structuredClone(response);
      forged.applied.effectiveScope.identityValues[field] = ['other'];
      forged.applied.effectiveScope.serviceName = 'other';
      expect(() => parseTraceOperationReceipt(forged, request, 'w', entity)).toThrow();
    }
  });
});
