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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadTraceServiceMetric, loadTraceServiceMetricCandidates } from './trace-service-metrics-api';

const { get } = vi.hoisted(() => ({ get: vi.fn<(path: string, options?: unknown) => Promise<unknown>>() }));
vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  apiMessageGet: get
}));
const scope = { serviceName: 'payment', serviceNamespace: 'shop', environment: 'staging', start: 1000, end: 2000 };
const context = { ...scope, entityId: null, entityType: null, entityName: null, operationName: null };
const metric = 'payment_transactions_total';
const signal = new AbortController().signal;

function metricResponse(environment = scope.environment, data: unknown[][] = [[1500, 0]]) {
  return {
    context,
    query: metric,
    datasource: 'greptime-promql',
    queryMode: 'promql',
    errorMessage: null,
    emptyStateReason: null,
    stats: null,
    results: {
      refId: 'a',
      status: 200,
      msg: null,
      frames: [
        {
          schema: {
            fields: [
              { name: 'time', type: 'time', unit: null },
              { name: 'value', type: 'number', unit: '{transaction}' }
            ],
            labels: {
              __name__: metric,
              service_name: scope.serviceName,
              service_namespace: scope.serviceNamespace,
              deployment_environment_name: environment
            },
            meta: null
          },
          data
        }
      ]
    }
  };
}

describe('Trace service metric requests', () => {
  beforeEach(() => get.mockReset());

  it('uses the selected span scope for discovery and rejects an unexpected window', async () => {
    const candidates = { context, source: 'backend-related-metrics', candidates: [{ query: metric }] };
    get.mockResolvedValueOnce(candidates);
    await expect(loadTraceServiceMetricCandidates(scope, signal)).resolves.toEqual([metric]);

    const url = new URL(get.mock.calls[0]![0], 'https://hertzbeat.example');
    expect(url.pathname).toBe('/api/ingestion/otlp/metrics/related');
    expect(Object.fromEntries(url.searchParams)).toEqual({ ...scope, start: '1000', end: '2000' });

    get.mockResolvedValueOnce({ ...candidates, context: { ...context, end: 2500 } });
    await expect(loadTraceServiceMetricCandidates(scope, signal)).rejects.toThrow();
  });

  it('checks exact inventory when related discovery resolves to a different service', async () => {
    get
      .mockResolvedValueOnce({
        context: { ...context, serviceName: 'other' },
        source: 'backend-related-metrics',
        candidates: [{ query: 'other_counter' }]
      })
      .mockResolvedValueOnce({ context, source: 'greptime-inventory', limit: 100, truncated: false, items: [] });

    await expect(loadTraceServiceMetricCandidates(scope, signal)).resolves.toEqual([]);
    const url = new URL(get.mock.calls[1]![0], 'https://hertzbeat.example');
    expect(url.pathname).toBe('/api/ingestion/otlp/metrics/inventory');
    expect(url.searchParams.get('serviceName')).toBe(scope.serviceName);
  });

  it('draws a recorded zero while keeping an empty response and a mismatched environment separate', async () => {
    get
      .mockResolvedValueOnce(metricResponse())
      .mockResolvedValueOnce(metricResponse(scope.environment, []))
      .mockResolvedValueOnce(metricResponse('other'))
      .mockResolvedValueOnce(metricResponse(scope.environment, [[2500, 42]]));
    await expect(loadTraceServiceMetric(scope, metric, signal)).resolves.toMatchObject({
      state: 'ready',
      panel: {
        outcome: {
          data: { series: [{ unit: '{transaction}', points: [{ timestamp: 1500, value: 0 }] }] }
        }
      }
    });
    const url = new URL(get.mock.calls[0]![0], 'https://hertzbeat.example');
    expect(Object.fromEntries(url.searchParams)).toEqual({ ...scope, start: '1000', end: '2000', query: metric });
    await expect(loadTraceServiceMetric(scope, metric, signal)).resolves.toEqual({ state: 'empty' });
    await expect(loadTraceServiceMetric(scope, metric, signal)).resolves.toEqual({
      state: 'unavailable',
      reason: 'malformed_data'
    });
    await expect(loadTraceServiceMetric(scope, metric, signal)).resolves.toEqual({
      state: 'unavailable',
      reason: 'malformed_data'
    });
  });
});
