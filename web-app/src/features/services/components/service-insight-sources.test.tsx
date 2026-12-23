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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { ServiceLogInsights } from '../model/service-log-insights';
import { ServiceInsightPanel } from './service-insight-panel';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } })
}));
afterEach(cleanup);

const query = {
  observed: true,
  serviceName: 'orders',
  serviceNamespace: 'sales',
  environment: 'prod',
  start: 1000,
  end: 2000,
  timeZone: 'UTC'
};
const apm = { start: 1000, end: 2000, requests: 12, comparableGroups: 0, totalFindings: 0, findings: [] };
const logs: ServiceLogInsights = {
  start: 1000,
  end: 2000,
  status: 'READY',
  logs: 64,
  classifiedLogs: 60,
  errors: 15,
  comparableGroups: 2,
  totalFindings: 1,
  findings: [
    {
      kind: 'ERROR_RATE',
      dimension: 'service.version',
      value: 'v3',
      cohort: { logs: 30, errors: 15 },
      comparison: { logs: 30, errors: 0 },
      logRecordUid: 'release-15',
      seenAt: 2000
    }
  ]
};
const show = () => (
  <MemoryRouter>
    <ServiceInsightPanel result={{ kind: 'ready', data: apm }} logs={{ kind: 'ready', data: logs }} query={query} />
  </MemoryRouter>
);

it('automatically opens a log-only finding and preserves the exact log and service return window', () => {
  render(show());
  expect(screen.getByText('service.version = v3')).toBeVisible();
  const link = screen.getByRole('link');
  const target = new URL(link.getAttribute('href')!, 'https://test.invalid');
  expect(target.searchParams.get('logRecordUid')).toBe('release-15');
  expect(target.searchParams.get('start')).toBe('2000');
  expect(target.searchParams.get('end')).toBe('2001');
  const origin = new URL(target.searchParams.get('servicesReturnTo')!, target);
  expect(origin.searchParams.get('serviceNamespace')).toBe('sales');
  expect(origin.searchParams.get('start')).toBe('1000');
  expect(origin.searchParams.get('end')).toBe('2000');
  expect(origin.searchParams.get('insightSource')).toBe('logs');
});

it('keeps a manually chosen signal selected when findings refresh', () => {
  const view = render(show());
  fireEvent.click(screen.getByRole('radio', { name: /services.insights.apm/ }));
  expect(screen.getByText('services.insights.insufficient')).toBeVisible();
  view.rerender(show());
  expect(screen.getByText('services.insights.insufficient')).toBeVisible();
  expect(screen.queryByText('service.version = v3')).toBeNull();
});

it('restores a quiet log investigation even when APM also has a measurable result', () => {
  render(
    <MemoryRouter>
      <ServiceInsightPanel
        result={{ kind: 'ready', data: { ...apm, comparableGroups: 2 } }}
        logs={{ kind: 'ready', data: { ...logs, totalFindings: 0, findings: [] } }}
        query={{ ...query, insightSource: 'logs' }}
      />
    </MemoryRouter>
  );
  expect(screen.getByRole('radio', { name: /services.insights.logs/ })).toBeChecked();
  expect(screen.getByText('services.insights.noLogOutlier')).toBeVisible();
});

it('shows a measured zero on the source without reporting an overall zero when another source lacks data', () => {
  render(
    <MemoryRouter>
      <ServiceInsightPanel
        query={query}
        result={{ kind: 'ready', data: apm }}
        logs={{ kind: 'ready', data: { ...logs, totalFindings: 0, findings: [] } }}
      />
    </MemoryRouter>
  );
  const summary = screen.getByText('services.insights.title');
  expect(summary).not.toHaveTextContent('0');
  fireEvent.click(summary);
  expect(screen.getByText('services.insights.logs · 0')).toBeVisible();
});
