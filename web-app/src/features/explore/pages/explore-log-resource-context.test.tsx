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

import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ExploreLogResourceContext } from './explore-log-resource-context';
import { exploreQueryKeys } from '../controller/explore-query-keys';
import type { LogRow } from '../model/explore-signal-contract';
import { buildEntityDetailPath } from '@/shared/navigation/app-paths';

const load = vi.hoisted(() => vi.fn());
vi.mock('../controller/use-log-resource-context', () => ({ useLogResourceContext: load }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const scope = { workspaceId: 'orders', username: 'alice' };
const window = { from: 1000, to: 2000 };
const selected = {
  uid: 'event-7',
  query: { signal: 'logs' as const, timeRange: 'last-30m' as const, source: 'self' as const, timeZone: 'UTC' },
  row: { logRecordUid: 'event-7', timeUnixNano: '1500000000', traceId: null, spanId: null } as LogRow,
  window
};
const span = {
  traceId: '11111111111111111111111111111111',
  spanId: '2222222222222222',
  name: 'page',
  service: 'storefront',
  timeUnixNano: '1500000000'
};
const data = {
  host: { id: '19', name: 'edge' },
  container: { id: '9007199254740993', name: 'ambiguous' },
  browserSession: { id: 'browser-5', activities: [span], truncated: true },
  catalogUnavailable: false,
  sessionUnavailable: false
};
function show(state: object) {
  load.mockReturnValue(state);
  render(
    <MemoryRouter>
      <ExploreLogResourceContext {...selected} />
    </MemoryRouter>
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it('scopes each request by source, owner, selection, window and refresh', () => {
  const key = exploreQueryKeys.logResourceContext(scope, selected.uid, 'self', window, 1);
  for (const next of [
    exploreQueryKeys.logResourceContext({ ...scope, username: 'bob' }, selected.uid, 'self', window, 1),
    exploreQueryKeys.logResourceContext({ ...scope, workspaceId: 'billing' }, selected.uid, 'self', window, 1),
    exploreQueryKeys.logResourceContext(scope, selected.uid, undefined, window, 1),
    exploreQueryKeys.logResourceContext(scope, 'other', 'self', window, 1),
    exploreQueryKeys.logResourceContext(scope, selected.uid, 'self', { from: 1001, to: 2000 }, 1),
    exploreQueryKeys.logResourceContext(scope, selected.uid, 'self', window, 2)
  ])
    expect(next).not.toEqual(key);
});
it('links to the catalog and the exact session span and keeps a selected log as the return target', () => {
  show({ data });
  expect(load).toHaveBeenCalledWith('event-7', window, 'self');
  const host = new URL(
    screen.getByRole('link', { name: 'explore.logContext.hostResource' }).getAttribute('href') ?? '',
    'https://local'
  );
  expect(host.pathname).toBe(buildEntityDetailPath(19));
  expect(screen.queryByRole('link', { name: 'explore.logContext.containerResource' })).toBeNull();
  const back = new URL(host.searchParams.get('returnTo') ?? '', 'https://local');
  expect(back.searchParams.get('logRecordUid')).toEqual(selected.uid);
  fireEvent.click(screen.getByText('explore.logContext.browserSession'));
  const trace = new URL(screen.getByRole('link', { name: /storefront/ }).getAttribute('href') ?? '', 'https://local');
  for (const url of [host, back, trace])
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      source: 'self',
      start: '1000',
      end: '2000',
      timeZone: 'UTC'
    });
  expect(Object.fromEntries(trace.searchParams)).toMatchObject({
    signal: 'traces',
    traceId: span.traceId,
    spanId: span.spanId
  });
  expect(screen.getByText('explore.logContext.sessionLimit')).toBeVisible();
});
it.each([{ isFetching: true }, { isPlaceholderData: true }, { isError: true }])(
  'does not display a previous response while the selected log is unavailable',
  state => {
    show({ ...state, data });
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  }
);
it('keeps resolved targets available on partial failures and lets the user retry', () => {
  const refetch = vi.fn();
  show({ data: { ...data, browserSession: null, sessionUnavailable: true }, refetch });
  expect(screen.getByRole('link')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'explore.logContext.retry' }));
  expect(refetch).toHaveBeenCalledOnce();
});
