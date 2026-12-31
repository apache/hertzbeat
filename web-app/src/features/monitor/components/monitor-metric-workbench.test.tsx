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

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { MonitorMetricCatalogEvidence, MonitorMetricWorkbenchController } from '../model/monitor-detail-model';
import { MonitorMetricWorkbench } from './monitor-metric-workbench';

const catalogCases: Array<[MonitorMetricCatalogEvidence, string]> = [
  [{ kind: 'fallback', options: [], references: ['summary'] }, 'monitorMetrics.catalogError'],
  [{ kind: 'unavailable', options: [] }, 'common.unavailable'],
  [{ kind: 'error', options: [] }, 'monitorMetrics.catalogError'],
  [{ kind: 'empty', options: [] }, 'monitorMetrics.noCatalog']
];

describe('MonitorMetricWorkbench', () => {
  it('keeps metric browsing available without layout and favorite writes in read-only mode', () => {
    renderWorkbench(controller({ readOnly: true }));
    expect(screen.getByRole('button', { name: 'summary.value' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: i18n.t('monitorMetrics.favorite') })).toBeNull();
    expect(screen.queryByRole('button', { name: i18n.t('monitorMetrics.layout.edit') })).toBeNull();
  });

  it('keeps a pending group visible until its first samples arrive', () => {
    renderWorkbench(
      controller({
        realtimeGroups: [{ ...realtimeGroup('summary'), result: { kind: 'loading', rows: [] } }]
      })
    );
    expect(screen.queryByText(i18n.t('monitorMetrics.noMatches'))).toBeNull();
    expect(within(screen.getByRole('article')).getByText(i18n.t('monitorMetrics.loading'))).toBeVisible();
    expect(screen.queryByText(i18n.t('monitorMetrics.live'))).toBeNull();
  });

  it('retries failed history independently and does not label a failed group as live', () => {
    const value = controller({
      realtimeGroups: [{ ...realtimeGroup('summary'), result: { kind: 'error', rows: [] } }],
      selectedHistoryChart: historyChart('summary.value', { kind: 'error', rows: [] })
    });
    renderWorkbench(value);
    const history = within(document.querySelector('[data-monitor-history-tray]') as HTMLElement);
    expect(history.getByText(i18n.t('monitorMetrics.historyError'))).toBeVisible();
    expect(screen.queryByText(i18n.t('monitorMetrics.live'))).toBeNull();
    fireEvent.click(history.getByRole('button', { name: i18n.t('common.retry') }));
    expect(value.actions.refreshHistoryChart).toHaveBeenCalledWith('summary.value');
    expect(value.actions.retryRealtime).not.toHaveBeenCalled();
    expect(value.actions.refresh).not.toHaveBeenCalled();
  });

  it('keeps an embedded group usable while the catalog can be retried locally', () => {
    const value = controller({ catalog: { kind: 'fallback', references: ['summary'], options: [] } });
    renderWorkbench(value);
    expect(screen.getByRole('heading', { name: 'summary' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.retry') }));
    expect(value.actions.retryCatalog).toHaveBeenCalledOnce();
    expect(value.actions.refresh).not.toHaveBeenCalled();
  });

  it('does not present failed favorites as an empty collection or lose the selected grouping', () => {
    const value = controller({ favoriteCollection: { kind: 'error' }, favorite: { kind: 'error' } });
    renderWorkbench(value);
    const warning = screen.getByText(i18n.t('monitorMetrics.favoritesError'));
    expect(warning).toBeVisible();
    expect(screen.getByRole('heading', { name: 'summary' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.retry') }));
    expect(value.actions.retryFavorites).toHaveBeenCalledOnce();
    expect(value.actions.refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /Favorites/ }));
    expect(screen.getAllByText(i18n.t('monitorMetrics.favoritesError'))).toHaveLength(1);
    expect(screen.getByRole('radio', { name: i18n.t('monitorMetrics.favorites') })).toBeChecked();
    expect(screen.queryByText(i18n.t('monitorMetrics.favoriteEmpty'))).toBeNull();
  });

  it('keeps empty history separate from a failed live group and never borrows another group’s field', () => {
    const value = controller({
      realtime: { kind: 'error', rows: [] },
      realtimeGroups: [
        { ...realtimeGroup('summary'), result: { kind: 'error', rows: [] } },
        { ...realtimeGroup('other'), result: { kind: 'ready', rows: [metricRow('value', '31337')] } }
      ],
      selectedHistoryChart: historyChart('summary.value', { kind: 'empty', rows: [] })
    });
    renderWorkbench(value);
    const history = document.querySelector('[data-monitor-history-tray]') as HTMLElement;
    expect(history).not.toHaveTextContent('31337');
    expect(history).not.toHaveTextContent(i18n.t('monitorMetrics.currentValue'));
    expect(within(history).getByText(i18n.t('monitorMetrics.historyEmpty'))).toBeVisible();
    expect(screen.getByText(i18n.t('monitorMetrics.realtimeError'))).toBeVisible();
  });

  it('does not reuse a current value from a different selection with the same field name', () => {
    renderWorkbench(
      controller({
        metricKey: 'other.value',
        realtime: { kind: 'ready', rows: [metricRow('value', '41412')] },
        selectedHistoryChart: historyChart('summary.value', { kind: 'empty', rows: [] })
      })
    );
    const tray = document.querySelector('[data-monitor-history-tray]');
    expect(tray).not.toHaveTextContent('41412');
    expect(tray).not.toHaveTextContent(i18n.t('monitorMetrics.currentValue'));
  });

  it('keeps the history image download in the header disabled while history is loading', () => {
    renderWorkbench(controller({ selectedHistoryChart: historyChart('summary.value', { kind: 'loading', rows: [] }) }));
    expect(screen.getByRole('button', { name: i18n.t('monitorMetrics.saveImage') })).toBeDisabled();
  });

  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows translated groups, fields and history captions while keeping metric and favorite identities raw', () => {
    const value = controller({
      metricLabels: { summary: 'Summary label', 'summary.metric.value': 'Value label' },
      selectedHistoryChart: historyChart('summary.value', { kind: 'loading', rows: [] })
    });
    renderWorkbench(value);
    expect(screen.getByRole('heading', { name: 'Summary label' })).toHaveAttribute('title', 'summary');
    expect(screen.getByRole('button', { name: 'summary.value' })).toHaveTextContent('Value label');
    expect(document.querySelector('[data-history-metric="summary.value"]')).toHaveTextContent(
      'Summary label / Value label'
    );
    fireEvent.click(screen.getByRole('button', { name: 'summary.value' }));
    expect(value.actions.setMetric).toHaveBeenCalledWith('summary.value');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('monitorMetrics.favorite') }));
    expect(value.actions.toggleRealtimeFavorite).toHaveBeenCalledWith('summary');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Value label' } });
    expect(screen.getByRole('button', { name: 'summary.value' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'value' } });
    expect(screen.getByRole('button', { name: 'summary.value' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'summary.value' } });
    expect(screen.getByRole('button', { name: 'summary.value' })).toBeInTheDocument();
  });

  it('adds the displayed history window to a dashboard when the investigation refreshed separately', () => {
    const timeWindow = { from: 1788631200000, to: 1788633000000 };
    const monitor = { id: 7, app: 'website' };
    const value = controller({
      dashboardMonitor: monitor,
      investigation: { kind: 'loading', window: { ...timeWindow, to: timeWindow.to + 60_000, timeZone: 'UTC' } },
      selectedHistoryChart: {
        ...historyChart('summary.responseTime', { kind: 'empty', rows: [] }),
        source: { ...monitor, timeWindow }
      }
    });
    const router = createMemoryRouter([
      { path: '/', element: workbenchNode(value) },
      { path: '/observability/dashboards', element: null }
    ]);
    render(<RouterProvider router={router} />);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('signalDashboard.addFromExplore') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('signalDashboard.native.bulkContinue') }));
    expect(router.state.location.state).toMatchObject({ dashboardPanelHandoff: { timeWindow } });
  });

  it('selects all chartable metrics or one collection group from monitor history before handing off', () => {
    const monitor = { id: 7, app: 'website' };
    const value = controller({
      dashboardMonitor: monitor,
      investigation: { kind: 'loading', window: { from: 1788631200000, to: 1788633000000, timeZone: 'UTC' } },
      selectedHistoryChart: historyChart('summary.responseTime', { kind: 'empty', rows: [] }),
      catalog: {
        kind: 'ready',
        options: [
          { key: 'summary.responseTime', group: 'summary', field: 'responseTime' },
          { key: 'summary.status', group: 'summary', field: 'status' },
          { key: 'system.mem', group: 'system', field: 'mem' },
          { key: 'system.host', group: 'system', field: 'host', historySupported: false }
        ]
      }
    });
    const router = createMemoryRouter([
      { path: '/', element: workbenchNode(value) },
      { path: '/observability/dashboards', element: null }
    ]);
    render(<RouterProvider router={router} />);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('signalDashboard.addFromExplore') }));
    const all = screen.getByRole('checkbox', { name: i18n.t('signalDashboard.native.bulkAll') });
    expect(all).toBePartiallyChecked();
    fireEvent.click(all);
    expect(all).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'host' })).not.toBeInTheDocument();
    fireEvent.click(all);
    fireEvent.click(
      screen.getByRole('checkbox', { name: i18n.t('signalDashboard.native.bulkGroup', { name: 'summary' }) })
    );
    fireEvent.click(screen.getByRole('button', { name: i18n.t('signalDashboard.native.bulkContinue') }));
    const state = router.state.location.state as {
      dashboardPanelHandoff: { document: { spec: { panels: Record<string, unknown> } } };
    };
    expect(Object.keys(state.dashboardPanelHandoff.document.spec.panels)).toHaveLength(2);
  });

  it('updates aliases without remapping the table identity when display resources change', () => {
    const value = controller({ metricLabels: { summary: 'First summary', 'summary.metric.value': 'First value' } });
    const rendered = renderWorkbench(value);
    expect(screen.getByRole('heading', { name: 'First summary' })).toBeInTheDocument();
    rendered.rerender(
      workbenchNode({
        ...value,
        state: { ...value.state, metricLabels: { summary: 'Second summary', 'summary.metric.value': 'Second value' } }
      })
    );
    expect(screen.queryByText('First value')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'summary.value' })).toHaveTextContent('Second value');
    expect(document.querySelector('[data-monitor-group="summary"]')).toBeInTheDocument();
  });

  it('translates matrix field and configured label columns without changing sample values', () => {
    renderWorkbench(
      controller({
        metricLabels: { 'summary.metric.host': 'Host label', 'summary.metric.value': 'Value label' },
        realtimeGroups: [
          {
            ...realtimeGroup('summary'),
            result: {
              kind: 'ready',
              rows: [
                { ...metricRow('value', '1'), labels: { host: 'a' } },
                { ...metricRow('value', '2'), key: '1:value', labels: { host: 'b' } }
              ]
            }
          }
        ]
      })
    );
    expect(screen.getByRole('columnheader', { name: 'Host label' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Value label' })).toBeInTheDocument();
    expect(within(screen.getByText('b').closest('tr')!).getByText('2')).toBeInTheDocument();
  });

  it('renders the selected current-value workspace without detached realtime, history, or favorite tabs', () => {
    const value = controller({
      catalog: {
        kind: 'ready',
        options: [
          { key: 'summary.responseTime', group: 'summary', field: 'responseTime', unit: 'ms' },
          { key: 'availability.status', group: 'availability', field: 'status' }
        ]
      },
      metricKey: 'summary.responseTime',
      favorite: { kind: 'ready', value: true, token: 'summary.responseTime' },
      favoriteCollection: { kind: 'ready', items: [{ key: 'summary', available: true }] },
      realtimeGroupNames: ['summary', 'availability'],
      realtimeGroups: [
        {
          ...realtimeGroup('summary'),
          favorite: { kind: 'ready', value: true, token: 'summary' },
          result: { kind: 'ready', rows: [{ ...metricRow('responseTime', '12'), unit: 'ms' }] }
        },
        {
          ...realtimeGroup('availability'),
          result: { kind: 'ready', rows: [metricRow('status', 'UP')] }
        }
      ],
      realtime: { kind: 'ready', rows: [{ ...metricRow('responseTime', '12'), unit: 'ms', collectedAt: 0 }] },
      selectedHistoryChart: historyChart('summary.responseTime', { kind: 'loading', rows: [] })
    });
    renderWorkbench(value);

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: i18n.t('monitorMetrics.allMetricCount', { count: 2 }) })).toBeChecked();
    expect(document.querySelector('[data-monitor-history-tray]')).toHaveAttribute(
      'data-history-metric',
      'summary.responseTime'
    );
    expect(document.querySelector('[data-monitor-history-tray]')).toHaveTextContent('Current: 12');

    fireEvent.click(screen.getByRole('button', { name: 'summary.responseTime' }));
    expect(value.actions.setMetric).toHaveBeenCalledWith('summary.responseTime');
    expect(value.actions.activateHistoryChart).toHaveBeenCalledWith('summary.responseTime');

    const row = document.querySelector('[data-monitor-metric="summary.responseTime"]')!;
    expect(within(row as HTMLElement).queryByRole('button', { name: i18n.t('monitorMetrics.unfavorite') })).toBeNull();
    expect(within(row as HTMLElement).queryByRole('button', { name: i18n.t('monitorMetrics.favorite') })).toBeNull();
    expect(
      within(document.querySelector('[data-monitor-history-tray]') as HTMLElement).queryByRole('button', {
        name: i18n.t('monitorMetrics.unfavorite')
      })
    ).toBeNull();
    expect(screen.getAllByRole('button', { name: i18n.t('monitorMetrics.unfavorite') })).toHaveLength(1);
  });

  it('renders one realtime sample as a dense field/value table without field-level favorites', () => {
    const value = controller({
      catalog: {
        kind: 'ready',
        options: [
          { key: 'summary.responseTime', group: 'summary', field: 'responseTime', unit: 'ms' },
          { key: 'summary.status', group: 'summary', field: 'status' }
        ]
      },
      realtimeGroups: [
        {
          ...realtimeGroup('summary'),
          result: {
            kind: 'ready',
            rows: [
              { ...metricRow('responseTime', '12'), unit: 'ms', collectedAt: 0 },
              { ...metricRow('status', 'UP'), collectedAt: 0 },
              metricRow('message', '—')
            ]
          }
        }
      ]
    });
    renderWorkbench(value);

    expect(screen.queryByRole('columnheader')).not.toBeInTheDocument();
    const responseTimeRow = document.querySelector('[data-monitor-metric="summary.responseTime"]')!;
    expect(within(responseTimeRow as HTMLElement).getByText('ms')).toBeInTheDocument();
    expect(within(responseTimeRow as HTMLElement).getByText('12')).toBeInTheDocument();
    expect(screen.getByText(new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' }).format(0))).toBeInTheDocument();
    expect(
      within(responseTimeRow as HTMLElement).queryByRole('button', { name: i18n.t('monitorMetrics.favorite') })
    ).toBeNull();
  });

  it('reserves the compact table width for metric identities and values only', () => {
    renderWorkbench(controller());

    const columns = screen.getByRole('table', { name: i18n.t('monitorMetrics.currentValues') }).querySelectorAll('col');
    expect(columns).toHaveLength(2);
    expect(columns[0]).toHaveAttribute('data-metric-column', 'identity');
    expect(document.querySelector('[data-metric-column="favorite"]')).toBeNull();
  });

  it('preserves the multi-sample label and field matrix', () => {
    renderWorkbench(
      controller({
        realtimeGroups: [
          {
            ...realtimeGroup('summary'),
            result: {
              kind: 'ready',
              rows: [
                { ...metricRow('qps', '10'), labels: { host: 'a' }, time: 1000 },
                { ...metricRow('threads', '2'), labels: { host: 'a' }, time: 1000 },
                { ...metricRow('qps', '11'), key: '1:qps', labels: { host: 'b' }, time: 2000 },
                { ...metricRow('threads', '3'), key: '1:threads', labels: { host: 'b' }, time: 2000 }
              ]
            }
          }
        ]
      })
    );

    expect(screen.getByRole('columnheader', { name: 'host' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'qps' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'threads' })).toBeInTheDocument();
    expect(within(screen.getByText('b').closest('tr')!).getByText('3')).toBeInTheDocument();
  });

  it('filters favorites, search, and groups through the single dashboard toolbar', () => {
    const value = controller({
      catalog: {
        kind: 'ready',
        options: [
          { key: 'summary.responseTime', group: 'summary', field: 'responseTime' },
          { key: 'availability.status', group: 'availability', field: 'status' }
        ]
      },
      favoriteCollection: { kind: 'ready', items: [{ key: 'summary', available: true }] },
      realtimeGroupNames: ['summary', 'availability'],
      realtimeGroups: [
        {
          ...realtimeGroup('summary'),
          favorite: { kind: 'ready', value: true, token: 'summary' },
          result: { kind: 'ready', rows: [metricRow('responseTime', '12')] }
        },
        { ...realtimeGroup('availability'), result: { kind: 'ready', rows: [metricRow('status', 'UP')] } }
      ]
    });
    renderWorkbench(value);

    fireEvent.click(screen.getByRole('radio', { name: /Favorites 1/ }));
    expect(screen.getByRole('heading', { name: 'summary' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'availability' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: i18n.t('monitorMetrics.allMetricCount', { count: 2 }) }));
    fireEvent.change(screen.getByRole('searchbox', { name: i18n.t('monitorMetrics.search') }), {
      target: { value: 'status' }
    });
    expect(screen.queryByRole('heading', { name: 'summary' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'availability' })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: i18n.t('monitorMetrics.search') }), {
      target: { value: '' }
    });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: i18n.t('monitorMetrics.groupFilter') }));
    fireEvent.click(
      screen.getAllByText('summary').find(element => element.classList.contains('ant-select-item-option-content'))!
    );
    expect(screen.getByRole('heading', { name: 'summary' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'availability' })).not.toBeInTheDocument();
  });

  it('uses the same two-way segmented control for metric view and history value mode', () => {
    renderWorkbench(controller({ selectedHistoryChart: historyChart('summary.value', { kind: 'loading', rows: [] }) }));

    expect(screen.getByRole('radiogroup', { name: i18n.t('monitorMetrics.metricView') })).toHaveClass('ant-segmented');
    expect(screen.getByRole('radiogroup', { name: i18n.t('monitorMetrics.historyMode') })).toHaveClass('ant-segmented');
  });

  it('keeps a keyboard control for on-demand history without IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const activate = vi.fn();
    const value = controller();
    value.historyOverview = {
      open: true,
      setOpen: vi.fn(),
      history: '30m',
      setHistory: vi.fn(),
      window: { from: 1_700_000_000_000, to: 1_700_001_800_000 },
      refresh: vi.fn(),
      activate,
      charts: [historyChart('summary.value', { kind: 'loading', rows: [] })]
    };
    renderWorkbench(value);
    const trigger = within(screen.getByRole('article')).getByRole('button', { expanded: false });
    expect(activate).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(activate).toHaveBeenCalledWith('summary.value', true);
    fireEvent.click(trigger);
    expect(activate).toHaveBeenLastCalledWith('summary.value', false);
  });

  it('loads the next realtime group batch when the fallback control enters the viewport', () => {
    let notifyIntersection: IntersectionObserverCallback | undefined;
    const observeMock = vi.fn();
    class MockIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        notifyIntersection = callback;
      }
      observe = observeMock;
      disconnect = vi.fn();
      unobserve = vi.fn();
      takeRecords = vi.fn();
      root = null;
      rootMargin = '';
      thresholds: number[] = [];
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    const value = controller({ hasMoreRealtimeGroups: true });

    renderWorkbench(value);
    const loadMore = screen.getByRole('button', { name: i18n.t('monitorMetrics.loadMore') });
    expect(observeMock).toHaveBeenCalledWith(loadMore);
    act(() =>
      notifyIntersection?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    );
    expect(value.actions.loadMoreRealtimeGroups).toHaveBeenCalledOnce();
  });

  it('does not promote a legacy field token to a whole-group favorite', () => {
    const value = controller({
      favoriteCollection: { kind: 'ready', items: [{ key: 'summary.value', available: false }] },
      realtimeGroups: [realtimeGroup('summary')]
    });
    renderWorkbench(value);

    expect(screen.getByRole('radio', { name: /Favorites 0/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Favorites 0/ }));
    expect(screen.queryByRole('heading', { name: 'summary' })).not.toBeInTheDocument();
    expect(screen.getByText(i18n.t('monitorMetrics.favoriteEmpty'))).toBeInTheDocument();
  });

  it('lets panel height own dense scrolling without a second expand surface', () => {
    const rows = Array.from({ length: 8 }, (_, index) => metricRow(`metric_${index + 1}`, String(index + 1)));
    const value = controller({
      catalog: {
        kind: 'ready',
        options: rows.map(row => ({ key: `summary.${row.field}`, group: 'summary', field: row.field }))
      },
      metricKey: 'summary.metric_8',
      favoriteCollection: { kind: 'ready', items: [{ key: 'summary.metric_8', available: false }] },
      realtimeGroups: [
        {
          ...realtimeGroup('summary'),
          result: { kind: 'ready', rows }
        }
      ]
    });
    renderWorkbench(value);

    const card = screen.getByRole('article');
    expect(within(card).getAllByRole('row')).toHaveLength(8);
    expect(within(card).getByRole('button', { name: 'summary.metric_7' })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'summary.metric_8' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Expand metric group/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['unavailable', 'common.unavailable'],
    ['error', 'monitorMetrics.realtimeError'],
    ['empty', 'monitorMetrics.empty']
  ] as const)('renders distinct realtime group %s evidence', (kind, key) => {
    const view = controller({ realtimeGroups: [{ ...realtimeGroup('summary'), result: { kind, rows: [] } }] });
    renderWorkbench(view);
    const retry = screen.queryByRole('button', { name: i18n.t('common.retry') });
    if (kind === 'empty') expect(retry).toBeNull();
    else {
      fireEvent.click(retry!);
      expect(view.actions.retryRealtime).toHaveBeenCalledWith('summary');
      expect(view.actions.refresh).not.toHaveBeenCalled();
    }
    expect(screen.getByText(i18n.t(key))).toBeInTheDocument();
  });

  it.each(catalogCases)('renders distinct catalog evidence %#', (catalog, key) => {
    const view = controller({ catalog, realtimeGroups: [] });
    renderWorkbench(view);
    const retry = screen.queryByRole('button', { name: i18n.t('common.retry') });
    if (catalog.kind === 'empty') expect(retry).toBeNull();
    else {
      fireEvent.click(retry!);
      expect(view.actions.retryCatalog).toHaveBeenCalledOnce();
      expect(view.actions.refresh).not.toHaveBeenCalled();
    }
    expect(screen.getByText(i18n.t(key)).closest('[data-state]')).toBeInTheDocument();
  });

  it('fails the selected history tray closed when storage is unavailable', () => {
    renderWorkbench(
      controller({
        selectedHistoryChart: historyChart('summary.value', { kind: 'loading', rows: [] }),
        historyAvailability: { kind: 'unavailable' }
      })
    );

    expect(screen.getByText(i18n.t('common.unavailable')).closest('[data-state]')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'summary.value' })).not.toBeInTheDocument();
  });

  it('controls exact history ranges, raw/aggregate mode, and refresh from an in-flow panel', () => {
    const value = controller({ selectedHistoryChart: historyChart('summary.value', { kind: 'loading', rows: [] }) });
    renderWorkbench(value);

    const range = screen.getByRole('combobox', { name: i18n.t('monitorMetrics.historyRange') });
    fireEvent.mouseDown(range);
    fireEvent.click(screen.getByText('4W'));
    expect(value.actions.setHistoryChartRange).toHaveBeenCalledWith('summary.value', '4W');

    fireEvent.click(screen.getByRole('radio', { name: i18n.t('monitorMetrics.aggregatedValues') }));
    expect(value.actions.setHistoryChartMode).toHaveBeenCalledWith('summary.value', true);
    expect(value.actions.setHistoryChartRange).not.toHaveBeenCalledWith('summary.value', '1W');
    fireEvent.click(
      within(document.querySelector('[data-monitor-history-tray]') as HTMLElement).getByRole('button', {
        name: i18n.t('monitorMetrics.refreshHistory')
      })
    );
    expect(value.actions.refreshHistoryChart).toHaveBeenCalledWith('summary.value');
    expect(screen.queryByRole('button', { name: i18n.t('monitorMetrics.collapseHistory') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('monitorMetrics.expandHistory') })).not.toBeInTheDocument();
  });

  it('offers one compact cross-signal menu containing only authoritative signal bindings', async () => {
    const value = controller({
      selectedHistoryChart: historyChart('summary.value', { kind: 'loading', rows: [] }),
      investigationSignals: ['metrics', 'logs']
    });
    renderWorkbench(value);

    fireEvent.click(screen.getByRole('button', { name: i18n.t('monitorMetrics.investigation.open') }));
    fireEvent.click(await screen.findByRole('menuitem', { name: i18n.t('explore.signals.logs') }));

    expect(value.actions.openInvestigationSignal).toHaveBeenCalledWith('logs');
    expect(screen.queryByRole('menuitem', { name: i18n.t('explore.signals.traces') })).not.toBeInTheDocument();
  });

  it('does not render an investigation affordance without an authoritative binding', () => {
    renderWorkbench(controller({ selectedHistoryChart: historyChart('summary.value', { kind: 'loading', rows: [] }) }));

    expect(screen.queryByRole('button', { name: i18n.t('monitorMetrics.investigation.open') })).not.toBeInTheDocument();
  });

  it('integrates layout editing into the dashboard command bar and places history before realtime panels', () => {
    renderWorkbench(controller({ selectedHistoryChart: historyChart('summary.value', { kind: 'loading', rows: [] }) }));

    const commandBar = document.querySelector('[data-hb-operational-command-bar]') as HTMLElement;
    const history = document.querySelector('[data-monitor-history-tray]') as HTMLElement;
    const realtime = screen.getByRole('article');

    expect(within(commandBar).getByRole('button', { name: i18n.t('monitorMetrics.layout.edit') })).toBeVisible();
    expect(history.compareDocumentPosition(realtime) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'summary' })).not.toBeInTheDocument();
  });

  it.each([
    ['ArrowUp', 8, 8],
    ['ArrowDown', 20, 20],
    ['ArrowUp', 12, 11],
    ['ArrowDown', 12, 13]
  ] as const)('resizes the editable history dock with %s and clamps it to the saved range', (key, height, expected) => {
    const value = controller({
      selectedHistoryChart: historyChart('summary.value', { kind: 'loading', rows: [] }),
      layout: {
        ...controller().state.layout,
        editing: true,
        layout: {
          ...controller().state.layout.layout,
          historyDock: { collapsed: false, height }
        }
      }
    });
    renderWorkbench(value);

    fireEvent.keyDown(screen.getByRole('separator', { name: i18n.t('monitorMetrics.layout.resizeHistory') }), {
      key
    });

    expect(value.actions.layout.changeHistoryDock).toHaveBeenCalledWith({ collapsed: false, height: expected });
  });

  it('pauses and resumes shared live refresh without hiding current values', () => {
    const value = controller();
    const rendered = renderWorkbench(value);

    fireEvent.click(screen.getByRole('button', { name: i18n.t('monitorMetrics.pause') }));
    expect(value.actions.setRefreshSeconds).toHaveBeenCalledWith(0);
    rendered.rerender(workbenchNode(controller({ refreshSeconds: 0 })));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('monitorMetrics.returnLive') }));
    expect(screen.getByRole('heading', { name: 'summary' })).toBeInTheDocument();
  });

  it.each([
    [{ kind: 'unavailable' as const }, 'monitorMetrics.favoritesError'],
    [{ kind: 'error' as const }, 'monitorMetrics.favoritesError'],
    [{ kind: 'empty' as const, items: [] }, 'monitorMetrics.favoriteEmpty']
  ])('renders distinct favorites evidence %#', (favoriteCollection, key) => {
    renderWorkbench(controller({ favoriteCollection }));
    fireEvent.click(screen.getByRole('radio', { name: /Favorites/ }));
    expect(screen.getAllByText(i18n.t(key)).length).toBeGreaterThan(0);
  });
});

function controller(
  statePatch: Partial<MonitorMetricWorkbenchController['state']> = {}
): MonitorMetricWorkbenchController {
  return {
    state: {
      catalog: { kind: 'ready', options: [{ key: 'summary.value', group: 'summary', field: 'value' }] },
      metricKey: 'summary.value',
      history: '30m',
      readOnly: false,
      historySupported: true,
      refreshSeconds: 90,
      favorite: { kind: 'ready', value: false },
      favoriteCollection: { kind: 'empty', items: [] },
      favoriteBusy: false,
      realtimeGroupNames: ['summary'],
      realtimeGroups: [realtimeGroup('summary')],
      hasMoreRealtimeGroups: false,
      historyAvailability: { kind: 'available' },
      historyCharts: [],
      investigation: { kind: 'inactive' },
      investigationSignals: [],
      hasMoreHistoryCharts: false,
      realtime: { kind: 'ready', rows: [metricRow('value', '12')] },
      historical: { kind: 'empty', rows: [] },
      layout: {
        readState: 'ready',
        editing: false,
        saving: false,
        revision: '',
        hasSavedLayout: false,
        layout: {
          schemaVersion: 1,
          mode: 'auto',
          columns: 12,
          items: [{ group: 'summary', x: 0, y: 0, w: 4, h: 10, collapsed: false, order: 0 }],
          historyDock: { collapsed: false, height: 12 }
        }
      },
      ...statePatch
    },
    actions: {
      setMetric: vi.fn(),
      setHistory: vi.fn(),
      setRefreshSeconds: vi.fn(),
      toggleFavorite: vi.fn(),
      toggleRealtimeFavorite: vi.fn(),
      revealRealtimeGroup: vi.fn(),
      loadMoreRealtimeGroups: vi.fn(),
      activateHistoryChart: vi.fn(),
      setHistoryChartRange: vi.fn(),
      setHistoryChartMode: vi.fn(),
      retryRealtime: vi.fn(),
      retryCatalog: vi.fn(),
      retryFavorites: vi.fn(),
      refreshHistoryChart: vi.fn(),
      retryInvestigation: vi.fn(),
      openInvestigationSignal: vi.fn(),
      loadMoreHistoryCharts: vi.fn(),
      refresh: vi.fn(),
      layout: {
        beginEdit: vi.fn(),
        cancelEdit: vi.fn(),
        changeItems: vi.fn(),
        changeHistoryDock: vi.fn(),
        save: vi.fn(),
        reset: vi.fn()
      }
    }
  };
}

function metricRow(field: string, value: string) {
  return { key: `0:${field}`, labels: {}, field, unit: null, value, time: null, collectedAt: null };
}

function realtimeGroup(group: string): MonitorMetricWorkbenchController['state']['realtimeGroups'][number] {
  return {
    group,
    favorite: { kind: 'ready', value: false },
    favoriteBusy: false,
    result: { kind: 'ready', rows: [metricRow('value', '12')] }
  };
}

function historyChart(
  key: string,
  result: MonitorMetricWorkbenchController['state']['historyCharts'][number]['result']
): MonitorMetricWorkbenchController['state']['historyCharts'][number] {
  const [group, field] = key.split('.');
  return { metric: { key, group: group!, field: field! }, history: '30m', interval: false, result };
}

function workbenchNode(value: MonitorMetricWorkbenchController) {
  return (
    <I18nextProvider i18n={i18n}>
      <MonitorMetricWorkbench {...value} />
    </I18nextProvider>
  );
}

function renderWorkbench(value: MonitorMetricWorkbenchController) {
  return render(workbenchNode(value));
}
