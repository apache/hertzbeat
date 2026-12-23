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

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { buildServicesPath } from '@/shared/navigation/services-path';
import type { ServiceObservationRow } from '../model/service-observation';
import { ObservedServiceOverview } from './observed-service-overview';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

const query = {
  observed: true,
  start: 1000,
  end: 61000,
  timeZone: 'Asia/Seoul',
  serviceName: 'checkout',
  serviceNamespace: 'cart',
  environment: 'canary'
};
const row: ServiceObservationRow = {
  identity: {
    workspaceId: 'team',
    entityType: 'service',
    entityId: null,
    serviceName: 'checkout',
    serviceNamespace: 'cart',
    deploymentEnvironment: 'canary'
  },
  nodeId: 'node-7',
  entity: null,
  state: 'ready',
  signals: ['traces', 'logs', 'metrics'],
  summary: {
    requestCount: 5,
    errorCount: 1,
    errorRate: 0.2,
    requestRatePerSecond: 0.5,
    latencyAverageMs: 11,
    latencyP95Ms: 29
  }
};
function show(value: ServiceObservationRow) {
  render(
    <MemoryRouter>
      <ObservedServiceOverview row={value} query={query} />
    </MemoryRouter>
  );
}
const destination = (name: string) => new URL(screen.getByRole<HTMLAnchorElement>('link', { name }).href);

it('shows measured RED and preserves the observed deployment, exact interval and return address in all three signals', () => {
  show(row);
  const overview = within(screen.getByRole('region', { name: 'services.overview' }));
  for (const text of ['checkout', 'cart', 'canary', '5', '1', '20%', '29 ms'])
    expect(overview.getByText(text)).toBeVisible();
  for (const [name, signal] of [
    ['services.openTraces', 'traces'],
    ['services.openLogs', 'logs'],
    ['services.openMetrics', 'metrics']
  ] as const) {
    const link = destination(name);
    expect(link.pathname).toBe('/explore');
    expect(Object.fromEntries(link.searchParams)).toMatchObject({
      signal,
      serviceName: 'checkout',
      serviceNamespace: 'cart',
      environment: 'canary',
      start: '1000',
      end: '61000',
      timeZone: 'Asia/Seoul',
      servicesReturnTo: buildServicesPath(query)
    });
  }
  const map = destination('topology.detail.viewCalls');
  expect(map.pathname).toBe('/topology');
  expect(Object.fromEntries(map.searchParams)).toMatchObject({
    centerNodeId: 'node-7',
    centerService: 'checkout',
    centerNamespace: 'cart',
    environment: 'canary',
    start: '1000',
    end: '61000',
    timeZone: 'Asia/Seoul',
    sourceKind: 'otlp-trace-call'
  });
});

it('does not show absent telemetry as zero or link to an unobserved signal', () => {
  show({ ...row, signals: ['logs'], summary: null, state: 'empty', nodeId: null });
  expect(screen.queryByText('0%')).toBeNull();
  expect(screen.getAllByRole('link')).toEqual([screen.getByRole('link', { name: 'services.openLogs' })]);
});

it('keeps real zeroes and leaves an invalid map target out of a readable service', () => {
  show({ ...row, nodeId: ' ', summary: { ...row.summary!, errorCount: 0, errorRate: 0 } });
  expect(screen.getByText('0%')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'topology.detail.viewCalls' })).toBeNull();
  expect(screen.getByRole('link', { name: 'services.openTraces' })).toBeVisible();
});

it('distinguishes an incident from a healthy request rate and uses the investigation zone', async () => {
  show({
    ...row,
    profile: {
      technology: null,
      application: null,
      team: null,
      health: 'critical',
      healthSource: 'incident',
      evaluatedAt: Date.UTC(2026, 11, 4, 20, 59, 37)
    }
  });
  const cause = screen.getByRole('button', {
    name: /serviceMap\.healthValues\.critical.*serviceMap\.incident.*05:59:37/u
  });
  fireEvent.click(cause);
  expect(await screen.findByRole('tooltip')).toHaveTextContent('serviceMap.incident');
});
