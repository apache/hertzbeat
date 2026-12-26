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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiMessageError, apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import { declareIncident, getIncident, type IncidentDraft } from './workspace-incident-api';

vi.mock('@/core/http/api-message', async original => ({
  ...(await original<typeof import('@/core/http/api-message')>()),
  apiMessagePut: vi.fn(),
  apiMessageGet: vi.fn()
}));
const firstKey = 'a9be0719-f0bc-4508-879e-584cd84382b6';
const nextKey = 'cd6d8797-b647-4403-a1e8-ffb0099ad876';
const signal: IncidentDraft['signal'] = {
  quickTitle: null,
  query: { signal: 'metrics', timeRange: 'last-1h', query: 'orders', start: 1000, end: 2000, timeZone: 'UTC' },
  reads: [
    {
      params: { query: 'orders', start: '1000', end: '2000' },
      query: 'orders',
      queryMode: 'range',
      datasource: 'Greptime-promql',
      frames: [
        {
          schema: {
            labels: { team: 'harbor' },
            meta: null,
            fields: [
              { name: 'time', type: 'time', unit: null },
              { name: 'orders', type: 'number', unit: '{item}' }
            ]
          },
          data: [[1000, '-1']]
        }
      ]
    }
  ]
};
const draft: IncidentDraft = { key: firstKey, title: 'Measured orders', severity: 'SEV2', signal };
const response = { ...draft, creator: 'operator', createdAt: 2001 };
beforeEach(() => {
  vi.stubGlobal('crypto', {});
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
it('retains the key across an unknown result and a reopened declaration', async () => {
  vi.mocked(apiMessagePut).mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(response);
  vi.mocked(apiMessageGet).mockRejectedValueOnce(new Error('temporarily offline'));
  await expect(declareIncident('team-a', 'operator', draft)).rejects.toThrow('response lost');
  expect(JSON.stringify(sessionStorage)).not.toContain('Measured orders');
  await expect(declareIncident('team-a', 'operator', { ...draft, key: nextKey })).resolves.toBe(firstKey);
  expect(vi.mocked(apiMessagePut).mock.calls.map(([path]) => path)).toEqual(
    Array(2).fill('/api/incidents/' + firstKey + '?workspaceId=team-a')
  );
  expect(sessionStorage.getItem('hb.pendingMetricIncidents')).toBeNull();
});
it('checks the retained first signal when recovering a lost success response', async () => {
  vi.mocked(apiMessagePut).mockRejectedValue(new Error('response lost'));
  vi.mocked(apiMessageGet)
    .mockResolvedValueOnce({ ...response, signal: { ...signal, quickTitle: 'Other graph' } })
    .mockResolvedValueOnce(response);
  await expect(declareIncident('team-a', 'operator', draft)).rejects.toThrow('response mismatch');
  await expect(declareIncident('team-a', 'operator', { ...draft, key: nextKey })).resolves.toBe(firstKey);
});
it.each([
  ['team-b', 'operator'],
  ['team-a', 'other']
])('keeps unresolved keys private to the declaring workspace and principal', async (workspace, identity) => {
  vi.mocked(apiMessagePut)
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce({ ...response, key: nextKey, creator: identity });
  vi.mocked(apiMessageGet).mockRejectedValueOnce(new Error('offline'));
  await expect(declareIncident('team-a', 'operator', draft)).rejects.toThrow();
  await expect(declareIncident(workspace, identity, { ...draft, key: nextKey })).resolves.toBe(nextKey);
});
it('handles invalid browser storage without losing the ability to declare', async () => {
  sessionStorage.setItem('hb.pendingMetricIncidents', 'null');
  vi.mocked(apiMessagePut).mockResolvedValueOnce(response);
  await expect(declareIncident('team-a', 'operator', draft)).resolves.toBe(firstKey);
});

it('reopens retained source samples when a calculated series has no finite result', async () => {
  const plan = {
    version: 1,
    queries: [{ refId: 'a', metric: 'orders' }],
    formulas: [{ id: 'f1', expression: 'a / 0' }]
  };
  const query = { ...signal.query, metricPlan: JSON.stringify(plan) };
  vi.mocked(apiMessageGet).mockResolvedValueOnce({ ...response, signal: { ...signal, query } });
  const cancel = new AbortController().signal;
  const saved = await getIncident('team-a', firstKey, cancel);
  expect(apiMessageGet).toHaveBeenCalledWith('/api/incidents/' + firstKey + '?workspaceId=team-a', { signal: cancel });
  expect(saved.series[0]?.points).toEqual([[1000, '-1']]);
  expect(saved.data.composition?.formulas[0]?.state).toBe('empty');
});
it('keeps a previously uncertain key while the browser has to sign in again', async () => {
  vi.mocked(apiMessagePut)
    .mockRejectedValueOnce(new Error('response lost'))
    .mockRejectedValueOnce(new ApiMessageError('sign in', { status: 401 }))
    .mockResolvedValueOnce(response);
  vi.mocked(apiMessageGet).mockRejectedValue(new Error('offline'));
  await expect(declareIncident('team-a', 'operator', draft)).rejects.toThrow('response lost');
  await expect(declareIncident('team-a', 'operator', { ...draft, key: nextKey })).rejects.toThrow('sign in');
  await expect(declareIncident('team-a', 'operator', { ...draft, key: nextKey })).resolves.toBe(firstKey);
});
