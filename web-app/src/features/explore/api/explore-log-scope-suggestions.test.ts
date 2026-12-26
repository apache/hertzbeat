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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import { buildSignalApiPath } from './explore-api';
import { buildLogScopeSuggestionRequest, loadLogScopeSuggestions } from './explore-log-scope-suggestions';
vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn(), apiMessagePostWithErrorEnvelope: vi.fn() }));
describe('log scope suggestions API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it('retains the complete submitted list scope and exact time without pagination', () => {
    const query = {
      signal: 'logs' as const,
      timeRange: 'last-30m' as const,
      query: 'timeout',
      serviceName: 'checkout',
      environment: 'prod',
      severityCategory: 'ERROR' as const,
      severityText: 'SEVERE',
      resourceFilter: 'service.version=1',
      hideNoise: true,
      pageIndex: 3
    };
    const window = { from: 100000, to: 200000 };
    const path = buildLogScopeSuggestionRequest(query, window, 'serviceName');
    const expected = new URLSearchParams(
      buildSignalApiPath({ ...query, start: window.from, end: window.to }).split('?')[1]
    );
    expected.delete('pageIndex');
    expected.delete('pageSize');
    expected.set('groupBy', 'service.name');
    expected.set('limit', '20');
    expected.set('orderBy', 'count-desc');
    expect(path).toBe('/api/logs/stats/group-by?' + expected.toString());
  });
  it.each(['serviceName', 'environment'] as const)(
    'posts calculated %s suggestions without broadening the scope',
    async dimension => {
      const fields = [{ id: 'c1', kind: 'formula', name: 'seconds', expression: '@duration_ms / 1000' }];
      const query = {
        signal: 'logs' as const,
        timeRange: 'last-30m' as const,
        searchSyntax: 'structured-v2',
        query: 'service:api AND env:prod AND #seconds:>=1',
        logCalculatedV2: JSON.stringify({ version: 2, nextFieldSeq: 2, fields }),
        serviceName: 'api',
        pageIndex: 4,
        hideNoise: true
      };
      const request = buildLogScopeSuggestionRequest(query, { from: 100000, to: 200000 }, dimension);
      const field = 'builtin:' + dimension;
      expect(request).toMatchObject({
        calculatedFields: { version: 2, fields },
        parameters: {
          start: '100000',
          end: '200000',
          search: query.query,
          searchSyntax: 'structured-v2',
          serviceName: 'api',
          hideNoise: 'true'
        },
        operation: { kind: 'facet', field, limit: 20 }
      });
      if (typeof request === 'string') throw new Error('Expected a calculated scope');
      expect(request.parameters).not.toHaveProperty('pageIndex');
      vi.mocked(apiMessagePostWithErrorEnvelope).mockResolvedValueOnce({
        version: 2,
        window: { start: 100000, end: 200000 },
        executed: {
          parameters: request.parameters,
          operation: request.operation,
          calculatedFields: {
            version: 2,
            fields: [{ ...fields[0], outputs: [{ name: 'seconds', type: 'number' }] }]
          }
        },
        result: {
          kind: 'facet',
          field,
          matchingTotal: 4,
          missingOrNullCount: 1,
          truncated: false,
          values: [
            { value: 'api', count: 2 },
            { value: 'unknown', count: 1 }
          ]
        }
      });
      const signal = new AbortController().signal;
      expect(await loadLogScopeSuggestions(request, dimension, signal)).toEqual(['api']);
      expect(apiMessagePostWithErrorEnvelope).toHaveBeenCalledWith('/api/logs/calculated/query', request, { signal });
      expect(apiMessageGet).not.toHaveBeenCalled();
    }
  );
  it('rejects wrong dimensions and returns bounded values without unknown or counts', async () => {
    vi.mocked(apiMessageGet).mockResolvedValueOnce({
      groupBy: 'service.name',
      groups: [
        { value: 'checkout', count: 8 },
        { value: 'unknown', count: 900 }
      ]
    });
    expect(await loadLogScopeSuggestions('/api/logs/stats/group-by?groupBy=service.name', 'serviceName')).toEqual([
      'checkout'
    ]);
    vi.mocked(apiMessageGet).mockResolvedValueOnce({ groupBy: 'severity', groups: [] });
    await expect(
      loadLogScopeSuggestions('/api/logs/stats/group-by?groupBy=service.name', 'serviceName')
    ).rejects.toThrow();
  });
});
