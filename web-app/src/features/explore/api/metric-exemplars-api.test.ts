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

import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import { loadMetricExemplars, metricExemplarsApiPath } from './metric-exemplars-api';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn() }));
const window = { from: 1000, to: 2000 };
const sample = {
  sampleTimeUnixNano: '1000000000',
  timeUnixNano: '999999999',
  value: '9007199254740993',
  unit: 'ms',
  traceId: null,
  spanId: null,
  labels: { host_name: 'east' }
};
const payload = { status: 'available', start: 1000, end: 2000, truncated: false, exemplars: [sample] };
const signal = new AbortController().signal;
afterEach(() => vi.clearAllMocks());

describe('metric exemplar evidence', () => {
  it('reads the submitted source scope, retaining exact numeric strings and absent context', async () => {
    const path = metricExemplarsApiPath(
      {
        signal: 'metrics',
        timeRange: 'last-30m',
        query: 'size_bytes',
        source: 'external',
        serviceName: 'cart',
        metricFilter: 'team!="a"'
      },
      window
    );
    const parsed = new URL(path, 'http://local');
    expect(parsed.pathname).toBe('/api/ingestion/otlp/metrics/console');
    expect(Object.fromEntries(parsed.searchParams)).toMatchObject({
      query: 'size_bytes',
      serviceName: 'cart',
      filter: 'team!="a"',
      start: '1000',
      end: '2000',
      evidence: 'exemplars'
    });
    vi.mocked(apiMessageGet).mockResolvedValue(payload);
    await expect(loadMetricExemplars(path, window, signal)).resolves.toEqual(payload);
    expect(apiMessageGet).toHaveBeenCalledWith(path, { signal });
  });

  it('requests the exact contributing instant with its original collector scope', () => {
    const path = metricExemplarsApiPath(
      {
        signal: 'metrics',
        timeRange: 'last-30m',
        query: 'size_bytes',
        collectorId: 'edge',
        intakeProfileId: 'otlp',
        serviceName: 'cart',
        serviceNamespace: 'commerce',
        environment: 'test',
        start: 1000,
        end: 2000,
        timeZone: 'UTC'
      },
      { from: 1100, to: 1100 }
    );
    expect(Object.fromEntries(new URL(path, 'http://local').searchParams)).toMatchObject({
      start: '1100',
      end: '1100',
      collectorId: 'edge',
      serviceName: 'cart',
      evidence: 'exemplars'
    });
  });

  it.each([
    { ...payload, end: 1999 },
    { ...payload, exemplars: [{ ...sample, sampleTimeUnixNano: '2000000001' }] },
    { ...payload, exemplars: [{ ...sample, traceId: '0'.repeat(32) }] },
    { ...payload, exemplars: [{ ...sample, value: 45 }] }
  ])('rejects mismatched or malformed evidence', async invalid => {
    vi.mocked(apiMessageGet).mockResolvedValue(invalid);
    await expect(loadMetricExemplars('/read', window, signal)).rejects.toThrow();
  });
});
