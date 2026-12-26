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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Grid } from 'antd';
import { ServicePerformanceDirectory as PerformanceDirectory } from './service-performance-directory';
import { useServiceTableLayout } from './use-service-table-layout';
import type { ServicesViewProps } from '../model/services-model';
import type { ServicePerformancePage } from '../model/service-performance-model';
function ServicePerformanceDirectory(props: ServicesViewProps) {
  const layout = useServiceTableLayout();
  return <PerformanceDirectory {...props} layout={layout} />;
}
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
beforeEach(() => vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ sm: true }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const identity = {
  workspaceId: 'default',
  entityId: '7',
  entityType: 'service',
  serviceName: 'checkout',
  serviceNamespace: null,
  deploymentEnvironment: 'prod'
};
const page: ServicePerformancePage = {
  state: 'ready',
  candidateLimit: 500,
  totalElements: 1,
  pageIndex: 0,
  pageSize: 10,
  sort: 'errorCount',
  order: 'desc',
  window: { start: 1000, end: 61000 },
  population: 'observed_server_spans',
  source: 'greptime_flow',
  resolutionSeconds: 60,
  content: [
    {
      entity: {
        id: 7,
        type: 'service',
        name: 'catalog',
        displayName: 'Checkout alias',
        identityCount: 1,
        monitorCount: 0,
        relationCount: 0,
        activeAlertCount: 0
      },
      identity,
      summary: {
        requestCount: 100,
        errorCount: 0,
        errorRate: 0.02,
        requestRatePerSecond: 1,
        latencyAverageMs: null,
        latencyP95Ms: null
      },
      state: 'ready'
    }
  ]
};
const idle = { kind: 'idle' } as const;
const props: ServicesViewProps = {
  state: {
    query: {},
    draft: { search: '', environment: '' },
    list: idle,
    detail: idle,
    red: idle,
    operations: idle,
    freshness: idle,
    validWindow: true,
    timeLabel: '',
    paths: { traces: '', logs: '', metrics: '' },
    performance: { kind: 'ready', data: page }
  },
  actions: {
    query: vi.fn(),
    updateDraft: vi.fn(),
    select: vi.fn(),
    directory: vi.fn(),
    directoryQuery: vi.fn(),
    page: vi.fn(),
    operation: vi.fn(),
    open: vi.fn(),
    refresh: vi.fn()
  }
};
it('shows canonical identity/alias and converts fractional percent once, preserving zero and null', () => {
  render(<ServicePerformanceDirectory {...props} />);
  expect(screen.getByText('2%')).toBeInTheDocument();
  expect(screen.getByText('0')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'services.unknown' })).toHaveTextContent('—');
  expect(screen.getByText('services.observation.ready')).toBeInTheDocument();
  expect(screen.getByText('Checkout alias')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'checkout' }));
  expect(props.actions.select).toHaveBeenCalledWith(7, identity);
});
it.each(['unavailable', 'scope_too_large'] as const)(
  'shows no ranked table for %s and offers explicit registered directory',
  state => {
    render(
      <ServicePerformanceDirectory
        {...props}
        state={{
          ...props.state,
          performance: {
            kind: 'ready',
            data: { ...page, state, totalElements: state === 'unavailable' ? null : 501, content: [] }
          }
        }}
      />
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'services.registered' }));
    expect(props.actions.directoryQuery).toHaveBeenCalledWith({
      view: 'registered',
      sort: undefined,
      order: undefined
    });
  }
);
it.each([0, 5])('recovers empty total %i without hiding an out-of-range page', totalElements => {
  render(
    <ServicePerformanceDirectory
      {...props}
      state={{
        ...props.state,
        query: { search: 'none', pageIndex: 4 },
        performance: { kind: 'ready', data: { ...page, totalElements, content: [] } }
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: totalElements ? 'services.firstPage' : 'services.clearFilters' }));
  if (totalElements) expect(props.actions.page).toHaveBeenCalledWith(0);
  else expect(props.actions.directoryQuery).toHaveBeenCalledWith({ search: '', environmentFilter: '' });
});
it('does not display cached ranking during loading or failure', () => {
  const { rerender } = render(
    <ServicePerformanceDirectory {...props} state={{ ...props.state, performance: { kind: 'loading' } }} />
  );
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  rerender(<ServicePerformanceDirectory {...props} state={{ ...props.state, performance: { kind: 'error' } }} />);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});

it.each([
  ['errorCount', 'services.errorRequests'],
  ['errorRate', 'services.errorRate'],
  ['requestCount', 'services.requests'],
  ['latencyP95Ms', 'services.latencyP95'],
  ['name', 'services.errorRequests']
])('keeps identity and selected %s metric together on narrow screens', (sort, label) => {
  vi.mocked(Grid.useBreakpoint).mockReturnValue({ sm: false });
  render(<ServicePerformanceDirectory {...props} state={{ ...props.state, query: { sort } }} />);
  expect(screen.getAllByRole('columnheader')).toHaveLength(2);
  expect(screen.getByRole('columnheader', { name: label })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'checkout' })).toBeInTheDocument();
  expect(screen.getByText('prod')).toBeInTheDocument();
  expect(screen.getByText('services.observation.ready')).toBeInTheDocument();
  if (sort === 'latencyP95Ms') expect(screen.getByRole('img', { name: 'services.unknown' })).toHaveTextContent('—');
});
it('keeps missing observations explicit in a narrow service cell without inventing zero', () => {
  vi.mocked(Grid.useBreakpoint).mockReturnValue({ sm: false });
  render(
    <ServicePerformanceDirectory
      {...props}
      state={{
        ...props.state,
        performance: {
          kind: 'ready',
          data: { ...page, content: [{ ...page.content[0]!, state: 'empty', summary: null }] }
        }
      }}
    />
  );
  expect(screen.getByText('services.observation.empty')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'services.unknown' })).toHaveTextContent('—');
  expect(screen.queryByText('0')).not.toBeInTheDocument();
});
it('keeps the same sort controls mounted while pending without old ranked row actions', () => {
  const { rerender } = render(<ServicePerformanceDirectory {...props} />);
  const sort = screen.getByRole('combobox', { name: 'services.sort' });
  const order = screen.getByRole('combobox', { name: 'services.order' });
  rerender(<ServicePerformanceDirectory {...props} state={{ ...props.state, performance: { kind: 'loading' } }} />);
  expect(screen.getByRole('combobox', { name: 'services.sort' })).toBe(sort);
  expect(screen.getByRole('combobox', { name: 'services.order' })).toBe(order);
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'checkout' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'common.retry' })).not.toBeInTheDocument();
});

it('resizes a metric, keeps keyboard focus when reordered and restores the initial layout', async () => {
  const { rerender } = render(<ServicePerformanceDirectory {...props} />);
  const header = () => screen.getByRole('columnheader', { name: 'services.requests' });
  const handle = () => within(header()).getByRole('separator');
  const field = () => within(header()).getByRole('button', { name: 'services.requests' });
  const order = () => screen.getAllByRole('columnheader').map(el => el.getAttribute('aria-label'));
  const initial = order();
  const width = Number(handle().getAttribute('aria-valuenow'));
  expect(width).toBeGreaterThan(0);
  fireEvent.keyDown(handle(), { key: 'ArrowRight' });
  expect(handle()).toHaveAttribute('aria-valuenow', String(width + 16));
  field().focus();
  fireEvent.keyDown(field(), { key: 'ArrowLeft' });
  expect(field()).toHaveFocus();
  expect(order()[0]).toBe('services.service');
  expect(order()[1]).toBe('services.requests');
  rerender(<ServicePerformanceDirectory {...props} state={{ ...props.state, performance: { kind: 'loading' } }} />);
  rerender(<ServicePerformanceDirectory {...props} />);
  expect(handle()).toHaveAttribute('aria-valuenow', String(width + 16));
  expect(order()[1]).toBe('services.requests');
  fireEvent.click(field());
  fireEvent.click(await screen.findByRole('menuitem', { name: 'common.columns.reset' }));
  expect(order()).toEqual(initial);
  expect(handle()).toHaveAttribute('aria-valuenow', String(width));
});

it('offers all fields on demand without losing the compact ranking', () => {
  vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ sm: false });
  render(<ServicePerformanceDirectory {...props} />);
  expect(screen.getAllByRole('columnheader')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'services.showAllColumns' }));
  expect(screen.getAllByRole('columnheader')).toHaveLength(7);
  fireEvent.click(screen.getByRole('button', { name: 'services.compactColumns' }));
  expect(screen.getAllByRole('columnheader')).toHaveLength(2);
});
