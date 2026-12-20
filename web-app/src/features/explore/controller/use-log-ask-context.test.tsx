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

import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useSearchParams, useNavigate } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { useLogAskContext } from './use-log-ask-context';
import { useExploreSubmission } from './use-explore-submission';
import { logAskWindowPatch } from '../model/log-ask-window';
import { exploreQueryNavigation } from './update-explore-search';
import {
  exploreQueryContext,
  exploreHandoffState,
  parseExploreQuery,
  type LogExploreQuery
} from '../model/explore-model';

vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({ session: { username: 'operator', workspaceId: 'home', roles: [] } })
}));

const end = 2_000_000;
const clock = { from: end - 1_800_000, to: end };
const route: LogExploreQuery = { signal: 'logs', timeRange: 'last-15m', timeZone: 'Asia/Shanghai' };

it('previews the route preset and unsubmitted fields at the ordinary history clock', () => {
  const { result, rerender } = renderHook(
    ({ query }: { query: LogExploreQuery }) => {
      const submission = useExploreSubmission(query, vi.fn());
      return { submission, ask: useLogAskContext(query, submission, clock) };
    },
    { initialProps: { query: route }, wrapper: MemoryRouter }
  );
  act(() => {
    result.current.submission.updateField({ field: 'searchSyntax', value: 'structured-v1' });
    result.current.submission.updateField({ field: 'query', value: 'message:rejected' });
  });
  expect(result.current.ask?.scope).toMatchObject({ start: '1100000', end: '2000000', search: 'message:rejected' });
  rerender({ query: { ...route, start: 40, end: 500 } });
  expect(result.current.ask?.scope).toMatchObject({ start: '40', end: '500', search: 'message:rejected' });
});

const approved = { preset: 'last-15m' as const, start: 1_100_000, end };
const expression = 'service:"payment" AND status:ERROR';

it('stages an approved window and the filter until the first ordinary submit', () => {
  const submit = vi.fn();
  const { result } = renderHook(
    () => {
      const query: LogExploreQuery = { ...route, timeRange: 'last-30m' };
      const submission = useExploreSubmission(query, submit);
      return { submission, ask: useLogAskContext(query, submission, clock) };
    },
    { wrapper: MemoryRouter }
  );
  act(() => result.current.ask!.apply(expression, approved));
  expect(submit).not.toHaveBeenCalled();
  expect(result.current.ask?.scope).toMatchObject({ start: '1100000', end: '2000000', search: expression });
  expect(result.current.submission.draft).toMatchObject({ logAskWindow: approved });
  act(() => result.current.submission.submit());
  expect(submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ query: expression, searchSyntax: 'structured-v1' }),
    approved
  );
  expect(result.current.submission.draft).toHaveProperty('logAskWindow', undefined);
});

it('retains relative mode at the accepted end and preserves the exact bounds after a clock advance', () => {
  expect(logAskWindowPatch(approved, end)).toEqual({ timeRange: 'last-15m', start: undefined, end: undefined });
  for (const anchor of [end + 1, undefined]) {
    expect(logAskWindowPatch(approved, anchor)).toEqual({ timeRange: 'last-15m', start: approved.start, end });
  }
});

it('drops a pending suggestion when switching to a shared exact route or going back', async () => {
  const { result } = renderHook(
    () => {
      const [params] = useSearchParams();
      const navigate = useNavigate();
      const query = parseExploreQuery(params);
      const submission = useExploreSubmission(query, vi.fn());
      return { navigate, ask: useLogAskContext(query, submission, clock) };
    },
    { wrapper: MemoryRouter }
  );
  await act(async () => {
    await result.current.navigate('/explore?signal=logs&timeRange=last-30m');
  });
  act(() => result.current.ask!.apply(expression, approved));
  await act(async () => {
    await result.current.navigate('/explore?signal=logs&timeRange=last-1h&start=500&end=10500&timeZone=UTC');
  });
  expect(result.current.ask?.pendingWindow).toBeUndefined();
  expect(result.current.ask?.scope).toMatchObject({ start: '500', end: '10500' });
  await act(async () => {
    await result.current.navigate(-1);
  });
  expect(result.current.ask?.pendingWindow).toBeUndefined();
  expect(result.current.ask?.scope).toMatchObject({ start: '200000', end: '2000000' });
});

it('keeps the collector and workspace filters on a shared preset when the accepted window must stay fixed', () => {
  const scoped: LogExploreQuery = {
    ...route,
    windowMode: 'preset',
    collectorId: 'c1',
    serviceName: 'payment',
    serviceNamespace: 'shop',
    environment: 'local'
  };
  const update = vi.fn<(path: string) => void>();
  exploreQueryNavigation(scoped, exploreQueryContext(scoped), clock, update).updateManualQuery(
    { query: expression, searchSyntax: 'structured-v1' },
    logAskWindowPatch(approved, end + 1000)
  );
  const actual = parseExploreQuery(new URL(update.mock.calls[0]![0], 'http://console.test').searchParams);
  expect(actual).toMatchObject({
    collectorId: 'c1',
    serviceName: 'payment',
    serviceNamespace: 'shop',
    start: approved.start,
    end: approved.end,
    timeZone: 'Asia/Shanghai'
  });
  expect(exploreHandoffState(actual)).toBe('scoped');
});
