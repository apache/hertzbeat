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

import { describe, expect, it, vi } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import { buildServicesPath, parseServicesQuery } from '@/shared/navigation/services-path';
import { servicesQueryKeys } from '../controller/services-query-keys';
import { loadServiceDirectory, loadServiceObservation } from './service-observation';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn() }));
const query = { start: 1000, end: 61000, serviceName: 'checkout', environment: 'prod', serviceNamespace: 'shop' };
const identity = {
  workspaceId: 'a',
  entityId: null,
  entityType: 'service',
  serviceName: 'checkout',
  serviceNamespace: 'shop',
  deploymentEnvironment: 'prod'
};
const row = { entity: null, identity, summary: null, state: 'empty', signals: ['metrics'] };
const page = {
  state: 'ready',
  candidateLimit: null,
  totalElements: 1,
  pageIndex: 0,
  pageSize: 10,
  sort: 'errorCount',
  order: 'desc',
  window: { start: 1000, end: 61000 },
  population: 'observed_server_spans',
  source: 'greptime_native_otlp',
  resolutionSeconds: 0,
  content: [row]
};

describe('receipt observations', () => {
  it('round trips the observed deployment without turning it into a registered service search', () => {
    const path = buildServicesPath({ ...query, observed: true, timeZone: 'UTC' });
    const params = new URL(path, 'https://example.test').searchParams;
    expect(parseServicesQuery(params)).toMatchObject({ ...query, observed: true, timeZone: 'UTC' });
    params.delete('serviceName');
    expect(parseServicesQuery(params).observed).toBeUndefined();
    expect(servicesQueryKeys.observation('a', query)).not.toEqual(servicesQueryKeys.observation('b', query));
  });

  it('reads the scoped directory and forwards cancellation without calling the assignment list', async () => {
    const signal = new AbortController().signal;
    vi.mocked(apiMessageGet).mockResolvedValueOnce(page);
    expect(await loadServiceObservation(query, 'a', signal)).toMatchObject(row);
    const [url, options] = vi.mocked(apiMessageGet).mock.calls.at(-1)!;
    const request = new URL(String(url), 'https://example.test');
    expect(request.pathname).toBe('/api/entities/services/observations/directory');
    expect(Object.fromEntries(request.searchParams)).toEqual({ ...query, start: '1000', end: '61000' });
    expect(options?.signal).toBe(signal);
  });

  it.each([
    { workspaceId: 'b' },
    { deploymentEnvironment: 'test' },
    { serviceName: 'order' },
    { serviceNamespace: null }
  ])('rejects an identity mismatch %o', async mismatch => {
    vi.mocked(apiMessageGet).mockResolvedValueOnce({
      ...page,
      content: [{ ...row, identity: { ...identity, ...mismatch } }]
    });
    await expect(loadServiceObservation(query, 'a')).rejects.toThrow('scope mismatch');
  });

  it('distinguishes no observation from a page or time range mismatch', async () => {
    vi.mocked(apiMessageGet)
      .mockResolvedValueOnce({ ...page, totalElements: 0, content: [] })
      .mockResolvedValueOnce({ ...page, pageIndex: 1, content: [] })
      .mockResolvedValueOnce({ ...page, window: { start: 1000, end: 61001 } });
    expect(await loadServiceObservation(query, 'a')).toBeNull();
    await expect(loadServiceObservation(query, 'a')).rejects.toThrow('scope mismatch');
    await expect(loadServiceObservation(query, 'a')).rejects.toThrow('scope mismatch');
  });
});

it('keeps the observation mounted when changing sources and isolates provider data by workspace', () => {
  const filtered = { ...query, frontendActivity: { journey: 'cart' }, insightSource: 'infrastructure' } as const;
  expect(servicesQueryKeys.observation('a', filtered)).toEqual(servicesQueryKeys.observation('a', query));
  expect(servicesQueryKeys.observation('a', { ...query, environment: 'canary' })).not.toEqual(
    servicesQueryKeys.observation('a', query)
  );
  const keys = (workspace: string) => [
    servicesQueryKeys.frontendActivity('store', workspace),
    servicesQueryKeys.profileInventory('store', workspace),
    servicesQueryKeys.insightSource('logs', 'store', workspace),
    servicesQueryKeys.costConfiguration(workspace),
    servicesQueryKeys.costs('store', workspace)
  ];
  const other = keys('b');
  keys('a').forEach((key, index) => expect(key).not.toEqual(other[index]));
});

describe('catalog observation directory', () => {
  const scope = { start: 1000, end: 61000, search: 'check + pay', environment: 'prod', pageIndex: 1 };
  const answer = { ...page, pageIndex: 1, totalElements: 11, sort: 'name', order: 'asc' };
  it('lists deployments by name using an independent page and no exact-service selection', async () => {
    const signal = new AbortController().signal;
    vi.mocked(apiMessageGet).mockResolvedValueOnce(answer);
    await expect(loadServiceDirectory(scope, 'a', signal)).resolves.toMatchObject(answer);
    const [path, options] = vi.mocked(apiMessageGet).mock.calls.at(-1)!;
    const url = new URL(path, 'https://example.test');
    expect(url.pathname).toBe('/api/entities/services/observations/directory');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      start: '1000',
      end: '61000',
      search: scope.search,
      environment: 'prod',
      pageIndex: '1',
      pageSize: '10',
      sort: 'name',
      order: 'asc'
    });
    expect(options?.signal).toBe(signal);
  });
  it.each([
    { pageIndex: 0 },
    { window: { start: 1000, end: 61001 } },
    { order: 'desc' },
    { sort: 'errorCount' },
    { content: [{ ...row, identity: { ...identity, workspaceId: 'b' } }] },
    { content: [{ ...row, identity: { ...identity, deploymentEnvironment: null } }] }
  ])('discards an out-of-scope directory %o', async mismatch => {
    vi.mocked(apiMessageGet).mockResolvedValueOnce({ ...answer, ...mismatch });
    await expect(loadServiceDirectory(scope, 'a')).rejects.toThrow();
  });
  it('rejects invalid scopes without issuing a broader read', async () => {
    vi.mocked(apiMessageGet).mockClear();
    for (const patch of [{ start: NaN }, { end: 99_000_000 }, { pageIndex: 1.2 }, { pageIndex: 2 ** 31 }]) {
      await expect(loadServiceDirectory({ ...scope, ...patch }, 'a')).rejects.toThrow();
    }
    expect(apiMessageGet).not.toHaveBeenCalled();
  });
});
