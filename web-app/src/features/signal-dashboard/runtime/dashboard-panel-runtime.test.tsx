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

import { initializeI18n, i18n } from '@/core/i18n/i18n';
import { RuntimeThemeContext } from '@/core/runtime-theme-context';
import { I18nextProvider } from 'react-i18next';
import { formatShortLocalTimeRange } from '@/shared/time';
import type { HertzBeatMetricQuery, HertzBeatMetricQueryOutcome } from '@/platform/perses';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  HertzBeatQuery,
  TraceGroups,
  HertzBeatLogAnalysisQuery,
  HertzBeatQueryOutcome,
  LogAnalysisEvidence
} from '@/platform/perses';
import { parseHertzBeatDashboardDocument, queryHertzBeatData } from '@/platform/perses';
import fixture from '@/platform/perses/model/fixtures/supported-dashboard.json';
import { DashboardPanelRuntime } from './dashboard-panel-runtime';
import { buildCalculatedPageRequest, loadCalculatedPage } from '@/features/explore/api/explore-log-calculated-v2-api';
import { buildExploreDashboardHandoff } from '@/features/explore/model/explore-dashboard-handoff';
import { ApiMessageError } from '@/core/http/api-message';

vi.mock('@/platform/perses', async importOriginal => ({
  ...(await importOriginal<typeof import('@/platform/perses')>()),
  queryHertzBeatData: vi.fn()
}));
vi.mock('@/features/explore/api/explore-log-calculated-v2-api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/explore/api/explore-log-calculated-v2-api')>()),
  loadCalculatedPage: vi.fn()
}));
const request = vi.mocked(queryHertzBeatData);
const calculatedRequest = vi.mocked(loadCalculatedPage);
const document = parseHertzBeatDashboardDocument(fixture);
const messages = {
  loading: 'Loading',
  inactive: 'Query to load',
  empty: 'No data',
  truncated: 'Truncated',
  truncationUnknown: 'Unknown coverage',
  runtimeError: 'Render failed',
  failures: {
    'perses.query.invalid': 'Invalid',
    'perses.query.permission': 'Forbidden',
    'perses.query.overloaded': 'Capacity',
    'perses.query.unavailable': 'Unavailable',
    'perses.query.contract': 'Contract'
  }
};
const props = {
  panelId: 'logs',
  panel: document.spec.panels.logs!,
  variables: document.spec.variables,
  variableValues: {},
  timeWindow: { from: 1_780_000_000_000, to: 1_780_000_060_000 },
  refreshRevision: 0,
  enabled: true,
  messages
};
function host(children: React.ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      {children}
    </QueryClientProvider>
  );
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('independent Dashboard panel runtime', () => {
  it('labels only a current unambiguous sample and drops it on gaps, new scopes or custom units', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
    await initializeI18n();
    const panel = structuredClone(document.spec.panels.jvm!);
    panel.spec.queries[0]!.spec.plugin.spec.query = {
      signal: 'metrics',
      queryKind: 'time-series',
      metric: { name: 'busy', monitor: { mode: 'fixed', app: 'host', group: 'processor', ids: [7] } }
    };
    const timestamp = props.timeWindow.to - 1000;
    const series = {
      name: 'server',
      key: '7',
      labels: {},
      unit: '%',
      collectionIntervalMs: 10000,
      points: [{ timestamp, value: 12.3456 }]
    };
    const respond = (lines: (typeof series)[]) =>
      vi
        .mocked<(query: HertzBeatMetricQuery) => Promise<HertzBeatMetricQueryOutcome>>(queryHertzBeatData)
        .mockResolvedValueOnce({
          state: 'ready',
          truncated: false,
          data: {
            timeWindow: props.timeWindow,
            source: 'GreptimeDB',
            series: lines
          }
        });
    const view = (refreshRevision: number) =>
      host(
        <RuntimeThemeContext.Provider value={{ theme: 'default', setTheme: vi.fn() }}>
          <I18nextProvider i18n={i18n}>
            <DashboardPanelRuntime
              {...props}
              panelId="jvm"
              panel={panel}
              timeZone="UTC"
              refreshRevision={refreshRevision}
            />
          </I18nextProvider>
        </RuntimeThemeContext.Provider>
      );
    respond([series]);
    const { rerender, container } = render(view(0));
    expect(await screen.findByText('12.35%')).toBeVisible();
    expect(container.querySelector('time')).toHaveAttribute('datetime', new Date(timestamp).toISOString());
    respond([{ ...series, points: [{ timestamp, value: 0 }] }]);
    rerender(view(1));
    expect(screen.queryByText('12.35%')).toBeNull();
    expect(await screen.findByText('0%')).toBeVisible();
    respond([{ ...series, points: [{ timestamp: timestamp - 40000, value: 88 }] }]);
    rerender(view(2));
    await screen.findByText(i18n.t('signalDashboard.sampleGap'));
    expect(screen.queryByText('88%')).toBeNull();
    expect(screen.getByText(i18n.t('signalDashboard.sampleGap'))).toBeVisible();
    expect(container.querySelector('time')).toHaveAttribute('datetime', new Date(timestamp - 40000).toISOString());
    respond([series, { ...series, key: '8' }]);
    rerender(view(3));
    await waitFor(() => expect(container.querySelector('[data-visualization-runtime="perses"]')).toBeInTheDocument());
    expect(container.querySelector('time')).toBeNull();
    expect(screen.queryByText(i18n.t('signalDashboard.sampleGap'))).toBeNull();
    panel.spec.plugin = { kind: 'TimeSeriesChart', spec: { yAxis: { format: { unit: 'percent-decimal' } } } };
    respond([series]);
    rerender(view(4));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(5));
    await waitFor(() => expect(screen.queryByRole('status', { name: panel.spec.display.name })).toBeNull());
    expect(container.querySelector('time')).toBeNull();
  });
  it('shows the actual sample span of each identically named monitor in the selected time zone', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
    await initializeI18n();
    const panel = structuredClone(document.spec.panels.jvm!);
    panel.spec.queries[0]!.spec.plugin.spec.query = {
      signal: 'metrics',
      queryKind: 'time-series',
      metric: { name: 'used', monitor: { mode: 'fixed', app: 'linux', group: 'memory', ids: [7, 8, 9] } }
    };
    const from = props.timeWindow.from + 1000;
    const spans = [7, 8].map(id => ({ id, name: 'server', range: { from, to: from + id * 1000 }, count: id }));
    vi.mocked<(query: HertzBeatMetricQuery) => Promise<HertzBeatMetricQueryOutcome>>(
      queryHertzBeatData
    ).mockResolvedValueOnce({
      state: 'ready',
      truncated: true,
      data: {
        timeWindow: props.timeWindow,
        source: 'GreptimeDB',
        sampleRanges: [...spans, { id: 9, name: 'server', count: 0, range: null }],
        series: [{ name: 'server', key: '7', labels: {}, points: [{ timestamp: from, value: 0 }] }]
      }
    });
    render(
      host(
        <RuntimeThemeContext.Provider value={{ theme: 'default', setTheme: vi.fn() }}>
          <I18nextProvider i18n={i18n}>
            <DashboardPanelRuntime {...props} panelId="jvm" panel={panel} timeZone="Asia/Shanghai" />
          </I18nextProvider>
        </RuntimeThemeContext.Provider>
      )
    );
    for (const { id, count, range: sampleRange } of spans) {
      const range = formatShortLocalTimeRange(sampleRange.from, sampleRange.to, {
        date: true,
        locale: i18n.language,
        timeZone: 'Asia/Shanghai'
      });
      expect(
        await screen.findByText(`server (#${id}) · ${i18n.t('signalDashboard.returnedSamples', { count, range })}`, {
          normalizer: text => text
        })
      ).toBeVisible();
    }
    expect(screen.getByText(`server (#9) · ${i18n.t('dashboard.v2.noSamples')}`)).toBeVisible();
    expect(request).toHaveBeenCalledOnce();
  });
  it('recolors an applied grouped trace query without losing its rows or fetching it again', async () => {
    const panel = structuredClone(document.spec.panels.traces!);
    panel.spec.queries[0]!.spec.plugin.spec.query = {
      signal: 'traces',
      queryKind: 'groups',
      population: 'matched_traces',
      groupBy: 'serviceName',
      orderBy: 'count-desc',
      limit: 20
    };
    type GroupQuery = Extract<HertzBeatQuery, { queryKind: 'groups' }>;
    vi.mocked<(query: GroupQuery) => Promise<HertzBeatQueryOutcome<TraceGroups>>>(queryHertzBeatData).mockResolvedValue(
      {
        state: 'ready',
        truncated: false,
        data: {
          state: 'ready',
          window: { start: props.timeWindow.from, end: props.timeWindow.to, endExclusive: false },
          population: 'matched_traces',
          coverage: { mode: 'window', rowLimit: null, scannedRows: null, truncated: false },
          data: {
            groups: [{ value: 'checkout', count: 7, errorCount: 1 }],
            totalCount: 7,
            membership: 'multiple',
            groupBy: 'serviceName',
            orderBy: 'count-desc',
            truncated: false
          }
        }
      }
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const viewPanel = (value: typeof panel) => (
      <QueryClientProvider client={client}>
        <DashboardPanelRuntime {...props} panelId="traces" panel={value} />
      </QueryClientProvider>
    );
    const view = render(viewPanel(panel));
    expect(await screen.findByText('checkout')).toBeVisible();
    const colors = new Set<string | undefined>();
    for (const mode of ['categorical', 'auto'] as const) {
      const styled = structuredClone(panel);
      if (styled.spec.plugin.kind !== 'TraceTable') throw new Error('Expected trace table');
      styled.spec.plugin.spec.visual = { palette: { mode } };
      view.rerender(viewPanel(styled));
      expect(screen.getByText('checkout')).toBeVisible();
      expect(screen.getByText('7')).toBeVisible();
      const mark = screen.getByText('checkout').closest('td')?.querySelector<HTMLElement>('[aria-hidden="true"]');
      expect(mark?.style.backgroundColor).toBeTruthy();
      colors.add(mark?.style.backgroundColor);
      expect(screen.queryByRole('alert')).toBeNull();
    }
    expect(colors.size).toBe(2);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('reopens a calculated panel through the verified POST path with exact scope', async () => {
    const logCalculatedV2 = JSON.stringify({
      version: 2,
      nextFieldSeq: 2,
      fields: [{ id: 'c1', kind: 'formula', name: 'upperService', expression: 'upper(@service)' }]
    });
    const handoff = buildExploreDashboardHandoff(
      {
        signal: 'logs',
        timeRange: 'last-30m',
        entityId: '17',
        serviceName: 'checkout',
        serviceNamespace: 'shop',
        environment: 'staging',
        searchSyntax: 'structured-v2',
        logCalculatedV2
      },
      { timeWindow: props.timeWindow, timeZone: 'UTC', title: 'Calculated logs', dashboardKey: 'calculated-logs' }
    );
    if (handoff.state !== 'ready') throw new Error('Expected supported handoff');
    const panel = parseHertzBeatDashboardDocument(JSON.parse(JSON.stringify(handoff.handoff.document))).spec.panels
      .explore!;
    calculatedRequest.mockResolvedValue({
      version: 2,
      window: { start: props.timeWindow.from, end: props.timeWindow.to },
      executed: {
        parameters: {},
        calculatedFields: {
          version: 2,
          fields: [
            {
              id: 'c1',
              kind: 'formula',
              name: 'upperService',
              expression: 'upper(@service)',
              outputs: [{ name: 'upperService', type: 'string' }]
            }
          ]
        },
        operation: { kind: 'page', pageIndex: 0, pageSize: 20, sort: { field: 'timestamp', direction: 'desc' } }
      },
      result: { kind: 'page', totalElements: 0, rows: [] }
    });
    const view = render(
      host(<DashboardPanelRuntime {...props} panel={panel} variables={[]} timeZone="Asia/Shanghai" />)
    );
    expect(await screen.findByText('No data')).toBeInTheDocument();
    expect(calculatedRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        logCalculatedV2,
        start: props.timeWindow.from,
        end: props.timeWindow.to,
        timeZone: 'Asia/Shanghai',
        entityId: '17',
        serviceName: 'checkout',
        serviceNamespace: 'shop',
        environment: 'staging'
      }),
      expect.any(AbortSignal)
    );
    expect(request).not.toHaveBeenCalled();
    const posted = buildCalculatedPageRequest(calculatedRequest.mock.calls[0]![0]);
    expect(posted.parameters).toMatchObject({
      start: String(props.timeWindow.from),
      end: String(props.timeWindow.to),
      entityId: '17',
      serviceName: 'checkout'
    });
    expect(posted.calculatedFields.fields[0]).toMatchObject({ name: 'upperService', expression: 'upper(@service)' });
    calculatedRequest.mockRejectedValueOnce(
      new ApiMessageError('observability_log_filter_invalid', {
        status: 400,
        data: { reason: 'calculated_budget_exceeded' }
      })
    );
    view.rerender(
      host(
        <DashboardPanelRuntime {...props} panel={panel} variables={[]} timeZone="Asia/Shanghai" refreshRevision={1} />
      )
    );
    expect(await screen.findByText('Capacity')).toBeInTheDocument();
    expect(screen.queryByText('No data')).not.toBeInTheDocument();
  });
  it('isolates one failed panel from a successful empty panel', async () => {
    request.mockResolvedValueOnce({ state: 'empty', truncated: false }).mockResolvedValueOnce({
      state: 'error',
      error: { kind: 'permission', messageKey: 'perses.query.permission', retryable: false }
    });
    render(
      host(
        <>
          <DashboardPanelRuntime {...props} />
          <DashboardPanelRuntime {...props} panelId="second" />
        </>
      )
    );
    expect(await screen.findByText('No data')).toBeInTheDocument();
    expect(await screen.findByText('Forbidden')).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('does not fetch disabled or invalid panels', () => {
    render(
      host(
        <>
          <DashboardPanelRuntime {...props} enabled={false} />
          <DashboardPanelRuntime {...props} panelId="invalid" variableValues={{ environment: 'not-an-option' }} />
        </>
      )
    );
    expect(screen.getByText('Query to load')).toBeInTheDocument();
    expect(screen.getByText('Invalid')).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
  it('aborts the retired query and prevents a late result from replacing the new scope', async () => {
    let finishOld!: (value: {
      state: 'error';
      error: { kind: 'permission'; messageKey: 'perses.query.permission'; retryable: false };
    }) => void;
    request
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finishOld = resolve;
          })
      )
      .mockResolvedValueOnce({ state: 'empty', truncated: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const wrap = (serviceName: string, enabled = true) => (
      <QueryClientProvider client={client}>
        <DashboardPanelRuntime {...props} variableValues={{ serviceName }} enabled={enabled} />
      </QueryClientProvider>
    );
    const view = render(wrap('old-service'));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const oldSignal = request.mock.calls[0]![1]!.signal!;
    view.rerender(wrap('new-service'));
    expect(await screen.findByText('No data')).toBeInTheDocument();
    expect(oldSignal.aborted).toBe(true);
    await act(async () => {
      finishOld({
        state: 'error',
        error: { kind: 'permission', messageKey: 'perses.query.permission', retryable: false }
      });
      await Promise.resolve();
    });
    expect(screen.queryByText('Forbidden')).not.toBeInTheDocument();
    expect(request.mock.calls[1]![0].context?.serviceName).toBe('new-service');
  });
  it('refreshes only the targeted panel and aborts pending work on unmount', async () => {
    request.mockResolvedValue({ state: 'empty', truncated: false });
    const client = new QueryClient();
    const wrap = (refreshRevision: number) => (
      <QueryClientProvider client={client}>
        <DashboardPanelRuntime {...props} refreshRevision={refreshRevision} />
        <DashboardPanelRuntime {...props} panelId="other" />
      </QueryClientProvider>
    );
    const view = render(wrap(0));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    request.mockImplementationOnce(() => new Promise(() => {}));
    view.rerender(wrap(1));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    const signal = request.mock.calls[2]![1]!.signal!;
    view.unmount();
    expect(signal.aborted).toBe(true);
  });

  it.each(['jvm', 'logs', 'traces', 'trace'])(
    'executes the resolved %s query through the controlled client',
    async id => {
      request.mockResolvedValue({ state: 'empty', truncated: false });
      render(host(<DashboardPanelRuntime {...props} panelId={id} panel={document.spec.panels[id]!} />));
      expect(await screen.findByText('No data')).toBeInTheDocument();
      expect(request).toHaveBeenCalledTimes(1);
      const [query, options] = request.mock.calls[0]!;
      expect(query.timeWindow).toEqual(props.timeWindow);
      expect(options?.signal).toBeInstanceOf(AbortSignal);
      if (id === 'trace')
        expect(query).toMatchObject({
          signal: 'traces',
          queryKind: 'gantt',
          traceId: '0123456789abcdef0123456789abcdef'
        });
      else expect(query.context?.serviceName).toBe('alpha-java-m2');
    }
  );

  it('shows a fresh loading state while retrying a settled failure', async () => {
    request
      .mockResolvedValueOnce({
        state: 'error',
        error: { kind: 'permission', messageKey: 'perses.query.permission', retryable: false }
      })
      .mockImplementationOnce(() => new Promise(() => {}));
    const client = new QueryClient();
    const wrap = (enabled: boolean) => (
      <QueryClientProvider client={client}>
        <DashboardPanelRuntime {...props} enabled={enabled} />
      </QueryClientProvider>
    );
    const view = render(wrap(true));
    expect(await screen.findByText('Forbidden')).toBeInTheDocument();
    view.rerender(wrap(false));
    view.rerender(wrap(true));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(screen.queryByText('Forbidden')).not.toBeInTheDocument();
  });

  it('aborts a pending request on disable and can query again after enabling', async () => {
    request
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({ state: 'empty', truncated: false });
    const client = new QueryClient();
    const wrap = (enabled: boolean) => (
      <QueryClientProvider client={client}>
        <DashboardPanelRuntime {...props} enabled={enabled} />
      </QueryClientProvider>
    );
    const view = render(wrap(true));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const signal = request.mock.calls[0]![1]!.signal!;
    view.rerender(wrap(false));
    await waitFor(() => expect(signal.aborted).toBe(true));
    expect(screen.getByText('Query to load')).toBeInTheDocument();
    view.rerender(wrap(true));
    expect(await screen.findByText('No data')).toBeInTheDocument();
  });
});
it('offers Cancel while fetching and Refresh after completion without a stale Retry action', async () => {
  let resolve!: (value: { state: 'empty'; truncated: false }) => void;
  request.mockImplementationOnce(
    () =>
      new Promise(done => {
        resolve = done;
      })
  );
  render(host(<DashboardPanelRuntime {...props} actions={{ retry: vi.fn(), cancel: vi.fn(), cancelled: false }} />));
  expect(await screen.findByRole('button', { name: 'common.cancel' })).toBeInTheDocument();
  act(() => resolve({ state: 'empty', truncated: false }));
  expect(await screen.findByRole('button', { name: 'common.refresh' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'common.cancel' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'signalDashboard.retryPanel' })).toBeNull();
});

it('renders analytical group evidence through the real Dashboard runtime instead of raw log rows', async () => {
  const panel = structuredClone(props.panel);
  Object.assign(panel.spec.queries[0]!.spec.plugin.spec, {
    query: {
      signal: 'logs',
      queryKind: 'analysis',
      analysis: { version: 1, representation: 'table', limit: 20, order: 'count-desc', minCount: 1 }
    }
  });
  vi.mocked<(query: HertzBeatLogAnalysisQuery) => Promise<HertzBeatQueryOutcome<LogAnalysisEvidence>>>(
    queryHertzBeatData
  ).mockResolvedValueOnce({
    state: 'ready',
    truncated: false,
    data: {
      kind: 'single',
      data: {
        window: { start: props.timeWindow.from, end: props.timeWindow.to },
        field: { id: 'builtin:serviceName', source: 'builtin', key: 'serviceName' },
        view: 'groups',
        limit: 20,
        order: 'count-desc',
        minCount: 1,
        matchingTotal: 7,
        truncated: false,
        intervalMs: null,
        groups: [{ kind: 'value', value: 'operational-group', count: 7, buckets: [] }]
      }
    }
  });
  render(host(<DashboardPanelRuntime {...props} panel={panel} />));
  expect(await screen.findByText('operational-group')).toBeVisible();
  expect(screen.getByText('7')).toBeVisible();
  expect(request).toHaveBeenCalledOnce();
});

it('resolves every panel query and does not hide a permission failure behind the first response', async () => {
  const panel = structuredClone(props.panel);
  const other = structuredClone(panel.spec.queries[0]!);
  Object.assign(other.spec.plugin.spec.query, { limit: 27 });
  panel.spec.queries.push(other);
  request.mockResolvedValueOnce({ state: 'empty', truncated: false }).mockResolvedValueOnce({
    state: 'error',
    error: { kind: 'permission', messageKey: 'perses.query.permission', retryable: false }
  });
  render(host(<DashboardPanelRuntime {...props} panel={panel} />));
  expect(await screen.findByText('Forbidden')).toBeInTheDocument();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1]?.[0]).toMatchObject({ limit: 27 });
  expect(screen.queryByText('No data')).not.toBeInTheDocument();
});

it('does not send a partial request set if a later query cannot resolve its variables', () => {
  const panel = structuredClone(props.panel);
  const other = structuredClone(panel.spec.queries[0]!);
  other.spec.plugin.spec.query.context = { serviceName: '${missing}' };
  panel.spec.queries.push(other);
  render(host(<DashboardPanelRuntime {...props} panel={panel} />));
  expect(screen.getByText('Invalid')).toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
});

it('aborts every request in a multi-query panel when it is hidden', async () => {
  const panel = structuredClone(props.panel);
  panel.spec.queries.push(structuredClone(panel.spec.queries[0]!));
  request.mockImplementation(() => new Promise(() => undefined));
  const view = render(host(<DashboardPanelRuntime {...props} panel={panel} />));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  view.unmount();
  for (const call of request.mock.calls) expect(call[1]?.signal?.aborted).toBe(true);
});
