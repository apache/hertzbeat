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

import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { ServiceInfrastructureInsights } from '../model/service-infrastructure-insights';
import { ServiceInfrastructureInsightResults } from './service-infrastructure-insight-results';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values: Record<string, string> = {}) => [key, ...Object.values(values)].join(' ')
  })
}));
afterEach(cleanup);

const data: ServiceInfrastructureInsights = {
  start: 1000,
  end: 2000,
  status: 'INSUFFICIENT_DATA',
  observedContainers: 2,
  observations: 12,
  totalFindings: 1,
  findings: [
    {
      kind: 'CONTAINER_WAITING',
      namespace: 'orders-blue',
      pod: 'canary',
      uid: 'uid-canary',
      container: 'orders',
      reason: 'CrashLoopBackOff',
      samples: 5,
      firstSeenAt: 1050,
      seenAt: 2000,
      query: '{__name__="kube_pod_container_status_waiting_reason",pod="canary"}'
    }
  ]
};
const path = '/explore/metrics?start=1000&end=2000&sample=canary';
const samplePath = vi.fn(() => path);
const view = (value: ServiceInfrastructureInsights, timeZone = 'UTC') => (
  <MemoryRouter>
    <ServiceInfrastructureInsightResults data={value} samplePath={samplePath} timeZone={timeZone} />
  </MemoryRouter>
);

it('shows measured coverage, workload, precise times and an actual Metrics link even with partial evidence', () => {
  render(view(data));
  expect(screen.getByText('services.infrastructureInsights.observedContainers').nextElementSibling).toHaveTextContent(
    '2'
  );
  expect(screen.getByText('services.infrastructureInsights.observations').nextElementSibling).toHaveTextContent('12');
  expect(screen.getByText('services.infrastructureInsights.insufficient')).toBeVisible();
  const li = screen.getByRole('listitem');
  for (const value of ['CrashLoopBackOff', 'orders-blue', 'canary', 'uid-canary', 'orders', '5']) {
    expect(within(li).getByText(value)).toBeVisible();
  }
  const times = within(li).getAllByRole('time');
  expect(times.map(time => time.getAttribute('datetime'))).toEqual([
    new Date(1050).toISOString(),
    new Date(2000).toISOString()
  ]);
  expect(times.every(time => Boolean(time.textContent))).toBe(true);
  expect(within(li).getByRole('link', { name: /orders-blue.*canary.*orders/ })).toHaveAttribute('href', path);
  expect(samplePath).toHaveBeenCalledWith(data.findings[0]);
});

it('shows both sides of a repeated local hour in the investigation zone and keeps the UTC instants', () => {
  const firstIso = '2026-11-01T05:30:00.125Z';
  const lastIso = '2026-11-01T06:30:00.125Z';
  const start = Date.parse(firstIso);
  const end = Date.parse(lastIso);
  const overlap = {
    ...data,
    start,
    end,
    findings: data.findings.map(row => ({ ...row, firstSeenAt: start, seenAt: end }))
  };
  const zone = 'America/New_York';
  const result = render(view(overlap, zone));
  const [first, last] = screen.getAllByRole('time');
  const zoneName = new Intl.DateTimeFormat(undefined, { timeZone: zone, timeZoneName: 'short' });
  const nameAt = (time: number) => zoneName.formatToParts(time).find(part => part.type === 'timeZoneName')!.value;
  expect(nameAt(start)).not.toBe(nameAt(end));
  expect(first).toHaveTextContent('01:30:00');
  expect(last).toHaveTextContent('01:30:00');
  expect(first).toHaveTextContent(nameAt(start));
  expect(last).toHaveTextContent(nameAt(end));
  expect(first).toHaveAttribute('datetime', firstIso);
  expect(last).toHaveAttribute('datetime', lastIso);

  result.rerender(view(overlap, 'UTC'));
  expect(first).toHaveTextContent('05:30:00');
  expect(last).toHaveTextContent('06:30:00');
  expect(first).toHaveAttribute('datetime', firstIso);
  expect(last).toHaveAttribute('datetime', lastIso);
});

it('replaces a previous sample with the measured running, sparse and absent states', () => {
  const result = render(view(data));
  for (const [status, message] of [
    ['READY', 'running'],
    ['INSUFFICIENT_DATA', 'insufficient'],
    ['NO_DATA', 'noData']
  ] as const) {
    result.rerender(
      view({
        ...data,
        status,
        findings: [],
        totalFindings: 0,
        observations: status === 'NO_DATA' ? 0 : 2,
        observedContainers: status === 'NO_DATA' ? 0 : 1
      })
    );
    expect(screen.getByText('services.infrastructureInsights.' + message)).toBeVisible();
    expect(screen.queryByRole('link')).toBeNull();
  }
});
