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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiMessageError } from '@/core/http/api-message';
import { executeTraceOperation } from './explore-trace-operation-api';
import { buildTraceOperationRequest } from './explore-trace-operation-request';
import { TRACE_OPERATION_EMPTY } from '../model/explore-trace-operation';
import { TraceOperationIncompatibleError } from '../model/explore-trace-operation-error';
vi.mock('@/core/auth/session-api', () => ({
  getSession: vi.fn(() => Promise.resolve({ authenticated: true, workspaceId: 'w' }))
}));
const request = () =>
  buildTraceOperationRequest(
    { signal: 'traces', timeRange: 'last-30m', traceOperation: TRACE_OPERATION_EMPTY },
    { from: 1000, to: 2000 },
    { kind: 'list', population: 'matched_traces' }
  );
describe('Physical operation transport fail closed', () => {
  const fetch = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetch);
  });
  afterEach(() => vi.unstubAllGlobals());
  it('keeps a manually entered Trace ID in the physical query scope', () => {
    const traceSearchId = '0123456789abcdef0123456789abcdef';
    const filtered = buildTraceOperationRequest(
      { signal: 'traces', timeRange: 'last-30m', traceOperation: TRACE_OPERATION_EMPTY, traceSearchId },
      { from: 1000, to: 2000 },
      { kind: 'list', population: 'matched_traces' }
    );
    expect(filtered.scope.traceId).toBe(traceSearchId);
  });
  it.each([404, 401, 403, 429])('does not fall back to GET after HTTP %s', async status => {
    fetch.mockResolvedValue(new Response('{}', { status }));
    const promise = executeTraceOperation(request());
    if (status === 404) await expect(promise).rejects.toBeInstanceOf(TraceOperationIncompatibleError);
    else await expect(promise).rejects.toBeInstanceOf(ApiMessageError);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith('/api/traces/query-v2', expect.anything());
  });
  it('keeps self telemetry on its selected source and out of the strict JSON body', async () => {
    const own = buildTraceOperationRequest(
      { signal: 'traces', timeRange: 'last-30m', source: 'self', traceOperation: TRACE_OPERATION_EMPTY },
      { from: 1000, to: 2000 },
      { kind: 'list', population: 'matched_traces' }
    );
    fetch.mockResolvedValue(new Response('{}', { status: 403 }));
    await expect(executeTraceOperation(own)).rejects.toBeInstanceOf(ApiMessageError);
    expect(fetch).toHaveBeenCalledWith('/api/traces/query-v2?source=self', expect.anything());
    expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).not.toHaveProperty('source');
  });
  it('rejects legacy or missing receipts without a second request', async () => {
    fetch.mockResolvedValue(new Response(JSON.stringify({ content: [], totalElements: 0 })));
    await expect(executeTraceOperation(request())).rejects.toBeInstanceOf(TraceOperationIncompatibleError);
    expect(fetch).toHaveBeenCalledOnce();
  });
});
