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

import { isCancelledError, QueryClient } from '@tanstack/react-query';
import { expect, it } from 'vitest';
import { ApiMessageError } from '@/core/http/api-message';
import { exploreQueryKeys } from './explore-query-keys';
import { loadAuthorizedEvidence } from './load-authorized-evidence';

const history = exploreQueryKeys.history({ signal: 'traces', timeRange: 'last-30m' }, { from: 1000, to: 2000 }, 0);
const trend = exploreQueryKeys.traceAnalytics('/api/traces/stats');
const spans = [...exploreQueryKeys.traceAnalytics('/api/traces/spans'), 3];

it.each([401, 403])('reports HTTP %s once while clearing cached and in-flight trace panels', async status => {
  const client = new QueryClient();
  const failure = new ApiMessageError('denied', { status });
  let release!: (value: string) => void;
  const late = new Promise<string>(resolve => {
    release = resolve;
  });
  client.setQueryData(history, 'old traces');
  client.setQueryData(trend, 'old trend');
  client.setQueryData(spans, 'old spans');
  const active = client.fetchQuery({ queryKey: spans, queryFn: ctx => loadAuthorizedEvidence(ctx, () => late) }).then(
    () => false,
    (error: unknown) => isCancelledError(error)
  );
  expect(client.getQueryState(spans)?.fetchStatus).toBe('fetching');
  await expect(
    client.fetchQuery({
      queryKey: history,
      queryFn: ctx => loadAuthorizedEvidence(ctx, () => Promise.reject(failure), 'traces')
    })
  ).rejects.toBe(failure);
  release('stale spans');
  expect(await active).toBe(true);
  expect(client.getQueryState(history)).toMatchObject({ status: 'error', error: failure, data: undefined });
  for (const key of [trend, spans]) {
    expect(client.getQueryState(key)).toMatchObject({
      fetchStatus: 'idle',
      data: undefined,
      dataUpdatedAt: 0,
      error: null
    });
  }
  await expect(
    client.fetchQuery({
      queryKey: trend,
      queryFn: ctx => loadAuthorizedEvidence(ctx, () => Promise.resolve('new trend'))
    })
  ).resolves.toBe('new trend');
  client.clear();
});
it('keeps an independent panel denial local and visible', async () => {
  const client = new QueryClient();
  const failure = new ApiMessageError('denied', { status: 403 });
  client.setQueryData(history, 'authorized traces');
  client.setQueryData(trend, 'old trend');
  await expect(
    client.fetchQuery({ queryKey: trend, queryFn: ctx => loadAuthorizedEvidence(ctx, () => Promise.reject(failure)) })
  ).rejects.toBe(failure);
  expect(client.getQueryState(trend)).toMatchObject({ status: 'error', data: undefined, error: failure });
  expect(client.getQueryData(history)).toBe('authorized traces');
  client.clear();
});
