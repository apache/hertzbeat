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
import type { ServiceInsights } from '../model/service-insights';
import { ServiceInsightPanel } from './service-insight-panel';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } })
}));
afterEach(cleanup);

const query = {
  observed: true,
  serviceName: 'orders',
  serviceNamespace: 'shop',
  environment: 'canary',
  start: 1000,
  end: 2000,
  timeZone: 'UTC'
};
const row = {
  kind: 'ERROR_RATE' as const,
  dimension: 'service.version',
  value: 'v2',
  cohort: { requests: 40, errors: 20, meanLatencyMs: 60 },
  comparison: { requests: 40, errors: 0, meanLatencyMs: 10 },
  traceId: '1'.repeat(32),
  spanId: '2'.repeat(16),
  seenAt: 1200,
  deployment: { time: 1100, version: 'v2', logUid: 'deployment-2' }
};
const data: ServiceInsights = {
  start: 1000,
  end: 2000,
  requests: 80,
  comparableGroups: 2,
  totalFindings: 1,
  findings: [row]
};
const panel = (value: ServiceInsights) => (
  <MemoryRouter>
    <ServiceInsightPanel logs={{ kind: 'idle' }} result={{ kind: 'ready', data: value }} query={query} />
  </MemoryRouter>
);

it('only shows a numerical result when enough requests could be compared', () => {
  const result = { ...data, requests: 4, comparableGroups: 0, totalFindings: 0, findings: [] };
  const view = render(panel(result));
  const summary = screen.getByText('services.insights.title');
  expect(summary).not.toHaveTextContent('0');
  fireEvent.click(summary);
  expect(screen.getByText('services.insights.insufficient')).toBeVisible();
  view.rerender(panel({ ...result, requests: 80, comparableGroups: 2 }));
  expect(screen.getByText('services.insights.title')).toHaveTextContent('0');
  expect(screen.getByText('services.insights.none')).toBeVisible();
});

it('opens the measured group with its exact trace and related deployment', () => {
  render(panel(data));
  expect(screen.getByText('service.version = v2')).toBeVisible();
  const trace = new URL(
    screen.getByRole('link', { name: 'exploreLog.openTrace' }).getAttribute('href')!,
    'https://test.invalid'
  );
  expect(trace.searchParams.get('traceId')).toBe(row.traceId);
  expect(trace.searchParams.get('spanId')).toBe(row.spanId);
  expect(trace.searchParams.get('servicesReturnTo')).toContain('serviceNamespace=shop');
  const log = new URL(
    screen.getByRole('link', { name: 'services.insights.deployment' }).getAttribute('href')!,
    'https://test.invalid'
  );
  expect(log.searchParams.get('logRecordUid')).toBe('deployment-2');
  expect(log.searchParams.get('servicesReturnTo')).toContain('environment=canary');
});

it('preserves a user-opened section across a refresh with no measured outlier', () => {
  const empty = { ...data, totalFindings: 0, findings: [] };
  const view = render(panel(empty));
  fireEvent.click(screen.getByText('services.insights.title'));
  expect(screen.getByText('services.insights.none')).toBeVisible();
  view.rerender(
    <MemoryRouter>
      <ServiceInsightPanel logs={{ kind: 'idle' }} result={{ kind: 'loading' }} query={query} />
    </MemoryRouter>
  );
  expect(screen.getByText('services.state.loading')).toBeVisible();
  view.rerender(panel(empty));
  expect(screen.getByText('services.insights.none')).toBeVisible();
});

it('keeps a collapsed recommendation closed when a refresh brings the same finding back', () => {
  const view = render(panel(data));
  fireEvent.click(screen.getByText('services.insights.title'));
  expect(screen.getByText('service.version = v2')).not.toBeVisible();
  view.rerender(
    <MemoryRouter>
      <ServiceInsightPanel logs={{ kind: 'idle' }} result={{ kind: 'loading' }} query={query} />
    </MemoryRouter>
  );
  view.rerender(panel(data));
  expect(screen.getByText('service.version = v2')).not.toBeVisible();
});
