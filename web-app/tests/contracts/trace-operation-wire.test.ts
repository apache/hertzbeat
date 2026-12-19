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
import { z } from 'zod';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  executeTraceOperation,
  loadTraceOperationAnalytics,
  loadTraceOperationList
} from '@/features/explore/api/explore-trace-operation-api';
import {
  buildTraceOperationRequest,
  serializeTraceOperationRequest,
  type OperationShape
} from '@/features/explore/api/explore-trace-operation-request';
import { TRACE_OPERATION_EMPTY, encodeTraceOperation } from '@/features/explore/model/explore-trace-operation';
import { TraceOperationIncompatibleError } from '@/features/explore/model/explore-trace-operation-error';
import { ApiMessageError } from '@/core/http/api-message';

const shapes: OperationShape[] = [
  { kind: 'list', population: 'matched_traces' },
  { kind: 'spans', population: 'matched_spans' },
  { kind: 'facets', population: 'matched_traces', field: 'operationName' },
  { kind: 'groups', population: 'matched_traces', field: 'operationName' },
  { kind: 'histogram', population: 'matched_traces' }
];
function requestPath(path: RequestInfo | URL) {
  return typeof path === 'string' ? path : path instanceof URL ? path.href : path.url;
}
function at<T>(values: T[], index: number): T {
  const value = values[index];
  if (value === undefined) throw new Error('Missing wire fixture');
  return value;
}
const query = { signal: 'traces' as const, timeRange: 'last-30m' as const, traceOperation: TRACE_OPERATION_EMPTY };
const window = { from: 1000, to: 2000 };
const request = (shape: OperationShape, partial = false, typed = false) => ({
  ...buildTraceOperationRequest(
    {
      ...query,
      ...(partial
        ? {
            serviceName: 'checkout',
            attributeFilter: 'span.name=B',
            query: 'A',
            entityId: '1',
            start: 1000,
            end: 2000,
            timeZone: 'UTC',
            traceId: '11111111111111111111111111111111',
            minDurationMs: 0,
            spanScope: 'root' as const
          }
        : {}),
      ...(typed
        ? {
            traceOperation: encodeTraceOperation({
              contract: 'trace-operation-set/v1',
              operationSet: { match: 'include', values: ['A', ' A ', 'a\\"b', 'é'] }
            })
          }
        : {})
    },
    window,
    shape
  ),
  requestId: '11111111-1111-4111-8111-111111111111'
});
let probeSequence = 0;
type ProbeReply = { status: number; body: string };
function probe(inputs: { wire: string; unavailable?: boolean }[]): ProbeReply[] {
  const java = process.env.HB_TRACE_JAVA;
  const classpath = process.env.HB_TRACE_JAVA_CP_FILE;
  if (!java || !classpath) throw new Error('The opt-in wire probe requires a packaged Java 25 reactor');
  const file = resolve(
    '../hertzbeat-manager/src/test/java/org/apache/hertzbeat/manager/setup/identity/TraceOperationWireProbe.java'
  );
  const child = spawnSync(java, ['-cp', readFileSync(classpath, 'utf8').trim(), file], {
    input: JSON.stringify(inputs),
    encoding: 'utf8',
    timeout: 60_000
  });
  if (child.status !== 0) throw new Error(child.stderr || child.stdout || 'Java wire probe failed');
  const line = child.stdout.split('\n').find(line => line.startsWith('HB_TRACE_WIRE_RESULT:'));
  if (!line) throw new Error('Java controller wire probe produced no result');
  const replies = z
    .array(z.object({ status: z.number().int(), body: z.string() }).strict())
    .parse(JSON.parse(line.slice('HB_TRACE_WIRE_RESULT:'.length)));
  if (process.env.HB_TRACE_WIRE_PROOF_DIR) {
    mkdirSync(process.env.HB_TRACE_WIRE_PROOF_DIR, { recursive: true });
    writeFileSync(
      resolve(process.env.HB_TRACE_WIRE_PROOF_DIR, `wire-${++probeSequence}.json`),
      JSON.stringify({ inputs, replies }, null, 2)
    );
  }
  return replies;
}
// This independently valid wire fixture lets response tests expose transport/receipt defects even while request serialization is red.
function validControllerWire(value: ReturnType<typeof request>) {
  const { operationSet, ...rest } = value;
  return JSON.stringify({
    ...rest,
    scope: Object.fromEntries(Object.entries(value.scope).filter(([, value]) => value !== null)),
    ...(operationSet === null ? {} : { operationSet })
  });
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.cookie = 'hb_ui_csrf=; Max-Age=0';
});
describe('Operation wire serialization', () => {
  it.each(shapes.map(shape => [shape.kind, shape] as const))(
    'omits optional nulls for %s without altering normalized state',
    (_kind, shape) => {
      const value = request(shape);
      const wire = serializeTraceOperationRequest(value);
      expect(wire).not.toHaveProperty('operationSet');
      expect(wire.scope).toEqual({ errorOnly: false, hideInternal: false });
      expect(value.operationSet).toBeNull();
      expect(value.scope.entityId).toBeNull();
      expect(wire.contract).toBe(value.contract);
    }
  );
  it('preserves exact typed literals and separate raw AND predicates', () => {
    const value = request(at(shapes, 0), true, true);
    const wire = serializeTraceOperationRequest(value);
    expect(wire.operationSet).toEqual(value.operationSet);
    expect(wire.scope.attributeFilter).toBe('span.name=B');
    expect(wire.scope.operationName).toBe('A');
  });
});
describe.skipIf(!process.env.HB_TRACE_JAVA_CP_FILE)(
  'TypeScript wire → real Java decoder/controller → real browser transport',
  () => {
    let ready: ProbeReply[], unavailable: ProbeReply[];
    beforeAll(() => {
      ready = probe(shapes.map(shape => ({ wire: validControllerWire(request(shape)) })));
      unavailable = probe(shapes.map(shape => ({ wire: validControllerWire(request(shape)), unavailable: true })));
    }, 90_000);
    it('accepts actual frontend wire for empty, partial, typed and partial+typed selections in all five shapes', () => {
      const inputs = shapes.flatMap(shape => [
        request(shape),
        request(shape, true),
        request(shape, false, true),
        request(shape, true, true)
      ]);
      const replies = probe(inputs.map(value => ({ wire: JSON.stringify(serializeTraceOperationRequest(value)) })));
      expect(replies.map(reply => reply.status)).toEqual(inputs.map(() => 200));
    }, 90_000);
    it('keeps the Java decoder strict against explicit optional nulls and null operation sets', () => {
      const value = request(at(shapes, 0));
      const valid = JSON.parse(validControllerWire(value));
      const inputs = ['entityId', 'entityType', 'traceId', 'spanScope'].map(field => ({
        wire: JSON.stringify({ ...valid, scope: { ...valid.scope, [field]: null } })
      }));
      inputs.push({ wire: JSON.stringify({ ...valid, operationSet: null }) });
      expect(probe(inputs).map(reply => reply.status)).toEqual(inputs.map(() => 400));
    }, 90_000);
    function installResponse(reply: ProbeReply) {
      vi.spyOn(crypto, 'randomUUID').mockReturnValue('11111111-1111-4111-8111-111111111111');
      document.cookie = 'hb_ui_csrf=unit-csrf';
      const fetch = vi.fn((path: RequestInfo | URL, init?: RequestInit) => {
        const pathname = requestPath(path);
        if (pathname === '/api/ui/session')
          return Promise.resolve(
            new Response(
              JSON.stringify({
                code: 0,
                data: {
                  authenticated: true,
                  username: 'wire-fixture',
                  roles: ['admin'],
                  workspaceId: 'team-a',
                  expiresAt: null
                }
              })
            )
          );
        expect(pathname).toBe('/api/traces/query-v2');
        expect(init?.credentials).toBe('same-origin');
        expect(new Headers(init?.headers).get('X-HertzBeat-CSRF')).toBe('unit-csrf');
        return Promise.resolve(
          new Response(reply.body, { status: reply.status, headers: { 'Content-Type': 'application/json' } })
        );
      });
      vi.stubGlobal('fetch', fetch);
      return fetch;
    }
    it.each(shapes.map((shape, index) => [shape.kind, index] as const))(
      'accepts the real bare ready %s response through the actual transport and validator',
      async (_kind, index) => {
        expect(at(ready, index).status).toBe(200);
        expect(JSON.parse(at(ready, index).body)).not.toHaveProperty('code');
        installResponse(at(ready, index));
        const result = await executeTraceOperation(request(at(shapes, index)));
        expect(result.evidence.state).toBe('ready');
        expect(result.applied?.effectiveScope.spanScope).toBeNull();
      }
    );
    it.each(shapes.map((shape, index) => [shape.kind, index] as const))(
      'accepts the real bare unavailable %s response without an applied receipt',
      async (_kind, index) => {
        installResponse(at(unavailable, index));
        const result = await executeTraceOperation(request(at(shapes, index)));
        expect(result.evidence.state).toBe('unavailable');
        expect(result.applied).toBeNull();
        expect(result.evidence.data).toBeNull();
      }
    );
    it.each([401, 403, 404, 429])(
      'preserves status %i and never retries the mutation or falls back to GET',
      async status => {
        const fetch = installResponse({ status, body: JSON.stringify({ errorCode: 'fixture_error' }) });
        const operation = executeTraceOperation(request(at(shapes, 0)));
        await expect(operation).rejects.toBeInstanceOf(
          status === 404 ? TraceOperationIncompatibleError : ApiMessageError
        );
        expect(fetch.mock.calls.filter(([path]) => requestPath(path) === '/api/traces/query-v2')).toHaveLength(1);
      }
    );
    it('maps every ready controller shape through the public list/analytics loaders', async () => {
      for (let index = 0; index < shapes.length; index++) {
        installResponse(at(ready, index));
        const shape = at(shapes, index);
        if (shape.kind === 'list') expect((await loadTraceOperationList(query, window)).totalElements).toBe(1);
        else
          expect(
            (await loadTraceOperationAnalytics(request(shape) as Parameters<typeof loadTraceOperationAnalytics>[0]))
              .state
          ).toBe('ready');
      }
    });
  }
);
