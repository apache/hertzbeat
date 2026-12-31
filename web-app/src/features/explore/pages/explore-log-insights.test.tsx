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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { loadLogPatternSample } from '../api/explore-log-patterns-api';
import { logInsightRequest } from '../controller/use-log-insight-sample';
import type { LogExploreQuery } from '../model/explore-query';
import type { LogRow } from '../model/explore-signal-contract';
import { ExploreLogInsights } from './explore-log-insights';
import { LogInsightFindings } from '../components/log-insight-findings';

const actor = { username: 'log-reader', workspaceId: 'test' };
vi.mock('../controller/use-log-preference-scope', () => ({ useLogPreferenceScope: () => actor }));
vi.mock('../api/explore-log-patterns-api', async original => ({
  ...(await original<typeof import('../api/explore-log-patterns-api')>()),
  loadLogPatternSample: vi.fn()
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
afterEach(() => {
  cleanup();
  vi.mocked(loadLogPatternSample).mockReset();
});

const query: LogExploreQuery = { signal: 'logs', timeRange: 'last-30m', serviceName: 'parcel', query: '@kind:order' };
const window = { from: 1000, to: 2000 };
function mount(total: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (q: LogExploreQuery) => (
    <QueryClientProvider client={client}>
      <ExploreLogInsights
        page={{ content: [], totalElements: total, totalPages: Math.ceil(total / 20), size: 20, number: 0 }}
        query={q}
        window={window}
        revision={3}
      />
    </QueryClientProvider>
  );
  const result = render(view(query));
  return (q: LogExploreQuery) => result.rerender(view(q));
}

it('does not sample beyond the budget or describe missing coverage as quiet', () => {
  mount(10001);
  expect(screen.getByText('explore.logInsights.limit')).toBeVisible();
  expect(loadLogPatternSample).not.toHaveBeenCalled();
});

it('discards large-read consent when the applied search changes and offers retry for an unavailable sample', async () => {
  vi.mocked(loadLogPatternSample).mockRejectedValue(new Error('storage unavailable'));
  const next = mount(1001);
  expect(loadLogPatternSample).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('explore.logInsights.analyze'));
  expect(await screen.findByText('explore.logInsights.unavailable')).toBeVisible();
  fireEvent.click(screen.getByText('common.retry'));
  await waitFor(() => expect(loadLogPatternSample).toHaveBeenCalledTimes(2));
  next({ ...query, query: '@kind:other' });
  expect(screen.getByText('explore.logInsights.analyze')).toBeVisible();
  expect(loadLogPatternSample).toHaveBeenCalledTimes(2);
});

it('binds the sample owner to the authenticated actor, effective window, source and refresh', () => {
  const request = logInsightRequest(actor, query, window, 1, 25);
  expect(logInsightRequest({ ...actor, workspaceId: 'peer' }, query, window, 1, 25).key).not.toEqual(request.key);
  expect(logInsightRequest({ ...actor, username: 'other' }, query, window, 1, 25).key).not.toEqual(request.key);
  expect(logInsightRequest(actor, { ...query, source: 'self' }, window, 1, 25).key).not.toEqual(request.key);
  expect(logInsightRequest(actor, query, { ...window, to: 2001 }, 1, 25).key).not.toEqual(request.key);
  expect(logInsightRequest(actor, query, window, 2, 25).key).not.toEqual(request.key);
});

it('marks mixed classification coverage as limited even with two comparable cohorts and periods', () => {
  const rows: LogRow[] = Array.from({ length: 50 }, (_, i) => ({
    timeUnixNano: String((i % 2 ? 1100 : 1600) * 1000000),
    severityNumber: i >= 48 ? 0 : 9,
    body: 'read',
    severityText: null,
    resource: { zone: i % 2 ? 'east' : 'west' },
    attributes: null,
    logRecordUid: null,
    observedTimeUnixNano: null,
    droppedAttributesCount: null,
    traceId: null,
    spanId: null,
    traceFlags: 0,
    resourceSchemaUrl: null,
    instrumentationScope: null,
    scopeSchemaUrl: null
  }));
  render(<LogInsightFindings rows={rows} window={window} timeZone="UTC" />);
  expect(screen.getByText('explore.logInsights.limited')).toBeVisible();
});
