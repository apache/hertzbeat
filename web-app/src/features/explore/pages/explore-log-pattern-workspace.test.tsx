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
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, expect, it, vi } from 'vitest';
import { loadLogPatternSample } from '../api/explore-log-patterns-api';
import { MemoryRouter } from 'react-router-dom';
import { ExploreLogPatternWorkspace, ServiceLogPatternSummary } from './explore-log-pattern-workspace';

vi.mock('../api/explore-log-patterns-api', () => ({
  buildLogPatternSamplePath: () => '/api/logs/list?proof=1',
  loadLogPatternSample: vi.fn()
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('shows sample failure and recovers the same query through Retry', async () => {
  vi.mocked(loadLogPatternSample)
    .mockRejectedValueOnce(new Error('store unavailable'))
    .mockResolvedValueOnce({ content: [], totalElements: 0, totalPages: 0, number: 0, size: 1000 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ExploreLogPatternWorkspace
        query={{ signal: 'logs', timeRange: 'last-30m', logAggregation: 'patterns' }}
        window={{ from: 1000, to: 2000 }}
        revision={0}
        t={((key: string) => key) as TFunction}
      />
    </QueryClientProvider>
  );
  expect(await screen.findByText('explore.logPatterns.error')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
  expect(await screen.findByText('explore.logPatterns.empty')).toBeVisible();
  expect(loadLogPatternSample).toHaveBeenCalledTimes(2);
});

it('opens the chosen variable, counts exact values, and filters raw members', async () => {
  const content = ['order 4 status=paid', 'order 5 status=pending', 'order 6 status=paid'].map((body, i) => ({
    body,
    logRecordUid: String(i),
    timeUnixNano: '1780000000000000000',
    observedTimeUnixNano: null,
    severityNumber: 9,
    severityText: 'INFO',
    traceId: null,
    spanId: null,
    traceFlags: null,
    resource: { 'service.name': 'orders' },
    resourceSchemaUrl: null,
    attributes: null,
    instrumentationScope: null,
    scopeSchemaUrl: null,
    droppedAttributesCount: null
  }));
  vi.mocked(loadLogPatternSample).mockResolvedValue({ content, totalElements: 3 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const t = ((key: string, options?: { index?: number }) => key + (options?.index ?? '')) as TFunction;
  render(
    <QueryClientProvider client={client}>
      <ExploreLogPatternWorkspace
        query={{ signal: 'logs', timeRange: 'last-30m', logAggregation: 'patterns' }}
        window={{ from: 1000, to: 2000 }}
        revision={0}
        t={t}
      />
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByText('?2', { selector: 'mark' }));
  const distribution = await screen.findByRole('region', { name: 'explore.logPatterns.distribution2' });
  const paid = within(distribution).getByRole('row', { name: /paid/ });
  expect(paid).toHaveTextContent('66.67%');
  fireEvent.click(within(paid).getByRole('button', { name: 'paid' }));
  const members = screen.getByRole('region', { name: 'explore.logPatterns.inspect' });
  expect(
    within(members)
      .getAllByRole('button', { name: /^order /u })
      .map(b => b.textContent)
  ).toEqual(['order 4 status=paid', 'order 6 status=paid']);
  fireEvent.click(screen.getByRole('button', { name: 'explore.logPatterns.variable1' }));
  expect(
    within(screen.getByRole('region', { name: 'explore.logPatterns.inspect' })).getByRole('button', {
      name: 'order 5 status=pending'
    })
  ).toBeVisible();
});

it('keeps counts visible on a service when every sampled message is excluded', async () => {
  const content = [
    {
      logRecordUid: 'empty',
      timeUnixNano: '1780000000000000000',
      observedTimeUnixNano: null,
      severityNumber: 9,
      severityText: 'INFO',
      body: ' ',
      attributes: null,
      droppedAttributesCount: null,
      traceId: null,
      spanId: null,
      traceFlags: null,
      resource: null,
      resourceSchemaUrl: null,
      instrumentationScope: null,
      scopeSchemaUrl: null
    }
  ];
  vi.mocked(loadLogPatternSample).mockResolvedValue({ content, totalElements: 1 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ServiceLogPatternSummary
          query={{ signal: 'logs', serviceName: 'orders', timeRange: 'last-30m', logAggregation: 'patterns' }}
          window={{ from: 1000, to: 2000 }}
        />
      </QueryClientProvider>
    </MemoryRouter>
  );
  expect(await screen.findByText('explore.logPatterns.empty')).toBeVisible();
  expect(screen.getByText('explore.logPatterns.summary')).toBeVisible();
  expect(screen.getByText('explore.logPatterns.excluded')).toBeVisible();
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getByRole('link')).toHaveAttribute('href', expect.stringContaining('logAggregation=patterns'));
});
