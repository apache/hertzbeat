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
  expect(field()).toHaveFocus();
  expect(handle()).toHaveAttribute('aria-valuenow', String(width));
});

it('offers all fields on demand without losing the compact ranking', () => {
  vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ sm: false });
  render(<ServicePerformanceDirectory {...props} />);
  expect(screen.getAllByRole('columnheader')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'services.showAllColumns' }));
  expect(screen.getAllByRole('columnheader')).toHaveLength(8);
  expect(screen.getByRole('columnheader', { name: 'serviceMap.health' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'services.compactColumns' }));
  expect(screen.getAllByRole('columnheader')).toHaveLength(2);
});

it('opens the reported monitor status with its evaluation time and never infers it from RED', async () => {
  const row = page.content[0]!;
  const entity = {
    ...row.entity,
    statusEvidence: { status: 'healthy', monitorTotal: 1, evaluatedAt: '2026-12-04T20:59:37Z' }
  };
  render(
    <ServicePerformanceDirectory
      {...props}
      state={{
        ...props.state,
        query: { timeZone: 'UTC' },
        performance: { kind: 'ready', data: { ...page, content: [{ ...row, entity }] } }
      }}
    />
  );
  const status = screen.getByRole('button', { name: /serviceMap\.healthValues\.healthy.*serviceMap\.monitor.*UTC/u });
  fireEvent.click(status);
  expect(await screen.findByRole('tooltip')).toHaveTextContent('20:59:37');
});
it.each([null, 'store'])(
  'opens monitor bindings without inventing a missing deployment when the registered namespace is %s',
  async serviceNamespace => {
    const rankedPage = { ...page, content: [{ ...page.content[0]!, identity: { ...identity, serviceNamespace } }] };
    const query = { start: 1000, end: 61000, timeZone: 'UTC' };
    const open = vi.fn<(path: string) => void>();
    render(
      <ServicePerformanceDirectory
        {...props}
        state={{
          ...props.state,
          query,
          performance: { kind: 'ready', data: rankedPage }
        }}
        actions={{ ...props.actions, open }}
      />
    );
    fireEvent.click(
      screen.getByRole('button', { name: /serviceMap\.healthValues\.unknown.*services\.noHealthEvidence/u })
    );
    const hint = await screen.findByRole('tooltip');
    fireEvent.click(within(hint).getByRole('button', { name: 'entity.sections.monitors' }));
    const target = new URL(open.mock.calls[0]![0], 'https://hertzbeat.local');
    expect(target.pathname).toBe('/entities/7');
    expect(target.hash).toBe('#entity-monitors');
    expect(target.searchParams.get('start')).toBe('1000');
    expect(target.searchParams.get('deployment')).toBe(serviceNamespace ? 'observed' : null);
    expect(target.searchParams.get('serviceName')).toBe(serviceNamespace ? 'checkout' : null);
    expect(target.searchParams.get('serviceNamespace')).toBe(serviceNamespace);
    expect(target.searchParams.get('environment')).toBe(serviceNamespace ? 'prod' : null);
    expect(target.searchParams.get('returnTo')).toContain('/observability/services?');
  }
);

it.each([
  ['services.service', 'name'],
  ['services.requests', 'requestCount'],
  ['services.errorRequests', 'errorCount'],
  ['services.errorRate', 'errorRate'],
  ['services.latencyP95', 'latencyP95Ms']
])('sorts %s on the server and reverses it without a third unsorted state', (title, sort) => {
  const directoryQuery = vi.fn();
  const renderSort = (order?: string) => (
    <ServicePerformanceDirectory
      actions={{ ...props.actions, directoryQuery }}
      state={{ ...props.state, query: order ? { sort, order } : { sort: sort === 'name' ? 'requestCount' : 'name' } }}
    />
  );
  const heading = () => screen.getByRole('columnheader', { name: title });
  const { rerender } = render(renderSort());
  fireEvent.click(heading());
  expect(directoryQuery).toHaveBeenLastCalledWith({ sort, order: 'desc' });
  rerender(renderSort('desc'));
  expect(heading()).toHaveAttribute('aria-sort', 'descending');
  fireEvent.keyDown(heading(), { key: 'Enter', keyCode: 13 });
  expect(directoryQuery).toHaveBeenLastCalledWith({ sort, order: 'asc' });
  rerender(renderSort('asc'));
  expect(heading()).toHaveAttribute('aria-sort', 'ascending');
  fireEvent.click(heading());
  expect(directoryQuery).toHaveBeenLastCalledWith({ sort, order: 'desc' });
  expect(directoryQuery).toHaveBeenCalledTimes(3);
});
it.each([false, true])('keeps observed namespaces and missing environments distinct (compact %s)', compact => {
  vi.mocked(Grid.useBreakpoint).mockReturnValue({ sm: !compact });
  const content = ['stage', null].map((deploymentEnvironment, i) => ({
    ...page.content[0]!,
    entity: { ...page.content[0]!.entity, id: i + 7, environment: 'catalog-default' },
    identity: { ...identity, entityId: String(i + 7), serviceNamespace: 'shop-' + i, deploymentEnvironment }
  }));
  const select = vi.fn();
  render(
    <ServicePerformanceDirectory
      actions={{ ...props.actions, select }}
      state={{ ...props.state, performance: { kind: 'ready', data: { ...page, content, totalElements: 2 } } }}
    />
  );
  for (const [i, link] of screen.getAllByRole('button', { name: 'checkout' }).entries()) {
    const cell = within(link.closest('td')!);
    expect(cell.getByTitle('services.namespace')).toHaveTextContent('shop-' + i);
    expect(within(link.closest('tr')!).getByText(i === 0 ? 'stage' : 'services.allEnvironments')).toBeInTheDocument();
    fireEvent.click(link);
    expect(select).toHaveBeenLastCalledWith(i + 7, content[i]!.identity);
  }
  expect(screen.queryByText('catalog-default')).toBeNull();
});
it('keeps keyboard and pointer column operations independent of server sorting', async () => {
  const directoryQuery = vi.fn();
  render(<ServicePerformanceDirectory {...props} actions={{ ...props.actions, directoryQuery }} />);
  const heading = () => screen.getByRole('columnheader', { name: 'services.requests' });
  const grip = () => within(heading()).getByRole('button');
  const edge = within(heading()).getByRole('separator');
  fireEvent.keyDown(grip(), { key: 'Enter', keyCode: 13 });
  fireEvent.keyDown(edge, { key: 'Enter', keyCode: 13 });
  fireEvent.keyDown(edge, { key: 'ArrowLeft' });
  fireEvent.click(grip());
  fireEvent.click(await screen.findByRole('menuitem', { name: 'common.columns.moveRight' }));
  expect(screen.getAllByRole('columnheader')[3]).toBe(heading());
  expect(directoryQuery).not.toHaveBeenCalled();
});
