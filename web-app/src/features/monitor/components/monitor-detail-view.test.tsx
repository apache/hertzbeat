/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { monitorParamTypes } from '../model/monitor-contract';
import { MonitorDetailView } from './monitor-detail-view';

const ready = {
  kind: 'ready' as const,
  detail: {
    monitor: { id: 7, name: 'checkout', app: 'website', instance: 'prod', status: 1, intervals: 0 },
    params: [],
    collector: null,
    grafanaDashboard: null,
    metrics: [{ name: 'summary', favorited: false }]
  }
};

describe('MonitorDetailView', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(cleanup);

  it('renders loading as status evidence', () => {
    renderView({ kind: 'loading' });
    expect(screen.getByRole('status')).toHaveAttribute('data-state', 'loading');
  });

  it.each([
    ['missing', 'common.notFound.description'],
    ['unavailable', 'common.unavailable'],
    ['error', 'common.routeError.description']
  ] as const)('renders distinct %s evidence', (kind, key) => {
    renderView({ kind });
    expect(screen.getByText(i18n.t(key)).closest('[data-state]')).toHaveAttribute(
      'data-state',
      kind === 'missing' ? 'empty' : kind
    );
    expect(screen.queryByText('checkout')).not.toBeInTheDocument();
  });

  it.each(['unavailable', 'error'] as const)('lets the operator retry a transient %s detail failure', kind => {
    const refresh = vi.fn();
    renderView({ kind }, { refresh });

    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.retry') }));

    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each(['loading', 'missing'] as const)('does not offer retry for the non-failure %s state', kind => {
    renderView({ kind });

    expect(screen.queryByRole('button', { name: i18n.t('common.retry') })).not.toBeInTheDocument();
  });

  it('shows status in the compact header and never repeats a matching endpoint', () => {
    renderView({ ...ready, detail: { ...ready.detail, monitor: { ...ready.detail.monitor, instance: 'checkout' } } });
    const header = document.querySelector('[data-hb-operational-page-header]') as HTMLElement;
    expect(header.closest('[data-hb-operational-page]')).toHaveAttribute('data-inset', 'compact');
    expect(within(header).getAllByText('checkout')).toHaveLength(1);
    expect(header).toHaveTextContent(i18n.t('monitor.status.available'));
    expect(header).toHaveTextContent('website');
  });

  it('renders strict ready evidence and passes embedded metrics through', () => {
    renderView(ready);
    expect(document.querySelector('[data-hb-operational-page][data-mode="workspace"]')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'checkout' })).toBeInTheDocument();
    expect(screen.getByText('checkout')).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('monitor.metadata.interval', { seconds: 0 }))).not.toBeInTheDocument();
    expect(screen.getByTestId('metrics')).toHaveTextContent('1');
  });

  it('keeps the native signal workspace before Grafana', () => {
    renderView(
      { ...ready, detail: { ...ready.detail, grafanaDashboard: grafana(true, 'https://grafana.example/d/ops') } },
      {
        signalView: <output data-testid="signal-view">signals</output>
      }
    );

    const signals = screen.getByTestId('signal-view');
    const dashboardFrame = screen.getByTitle(i18n.t('monitor.grafana.title'));
    expect(signals.compareDocumentPosition(dashboardFrame) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('preserves the established monitor identity, schedule, labels, annotations, and audit timestamps', () => {
    renderView({
      ...ready,
      detail: {
        ...ready.detail,
        monitor: {
          ...ready.detail.monitor,
          scheduleType: 'cron',
          cronExpression: '0 */5 * * * *',
          labels: { environment: 'production' },
          annotations: { owner: 'platform' },
          gmtCreate: 0,
          gmtUpdate: '2026-07-25T10:30:00Z'
        }
      }
    });

    fireEvent.click(screen.getByRole('button', { name: i18n.t('monitor.metadata.viewConfiguration') }));

    expect(screen.getByText(i18n.t('monitor.metadata.id'))).toBeInTheDocument();
    expect(
      within(screen.getByRole('dialog', { name: i18n.t('monitor.metadata.configuration') })).getByText('0 */5 * * * *')
    ).toBeInTheDocument();
    expect(screen.getByText('environment')).toBeInTheDocument();
    expect(screen.getByText('production')).toBeInTheDocument();
    expect(screen.getByText('owner')).toBeInTheDocument();
    expect(screen.getByText('platform')).toBeInTheDocument();
    const configuration = screen.getByRole('dialog', { name: i18n.t('monitor.metadata.configuration') });
    expect(within(configuration).getByText(i18n.t('monitor.metadata.created'))).toBeInTheDocument();
    expect(within(configuration).getByText(i18n.t('monitor.metadata.updated'))).toBeInTheDocument();
  });

  it('keeps metrics in the default workspace and moves verbose configuration into an on-demand drawer', () => {
    renderView({
      ...ready,
      detail: {
        ...ready.detail,
        params: [
          { id: 1, monitorId: 7, field: 'host', type: 1, paramValue: '127.0.0.1' },
          { id: 2, monitorId: 7, field: 'timeout', type: 0, paramValue: '6000' },
          {
            id: 3,
            monitorId: 7,
            field: 'password',
            type: monitorParamTypes.encrypted,
            paramValue: 'private-encrypted-wire-value'
          }
        ]
      }
    });

    expect(screen.getByTestId('metrics')).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('monitor.metadata.parameters'))).not.toBeInTheDocument();
    expect(screen.queryByText('host')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: i18n.t('monitor.metadata.viewConfiguration') }));

    expect(screen.getByRole('dialog', { name: i18n.t('monitor.metadata.configuration') })).toBeInTheDocument();
    expect(screen.getByText(i18n.t('monitor.metadata.parameters'))).toBeInTheDocument();
    expect(screen.getByText('host')).toBeInTheDocument();
    expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
    expect(screen.getByText('timeout')).toBeInTheDocument();
    expect(screen.getByText('6000')).toBeInTheDocument();
    expect(screen.getByText('password')).toBeInTheDocument();
    expect(screen.getByText('••••••••')).toBeInTheDocument();
    expect(screen.queryByText('host = 127.0.0.1')).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('private-encrypted-wire-value');
  });

  it('keeps the monitor identity as the only page heading and leaves metadata in the configuration drawer', () => {
    renderView({
      ...ready,
      detail: {
        ...ready.detail,
        collector: 'collector-a',
        monitor: { ...ready.detail.monitor, gmtUpdate: '2026-07-25T10:30:00Z' }
      }
    });

    expect(screen.getByRole('heading', { level: 2, name: 'checkout' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: i18n.t('monitor.detail') })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: i18n.t('monitor.metadata.summary') })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: i18n.t('monitor.metadata.viewConfiguration') }));

    expect(screen.getByRole('dialog', { name: i18n.t('monitor.metadata.configuration') })).toHaveTextContent(
      'collector-a'
    );
  });

  it('closes configuration when the route resolves to a different monitor', () => {
    const rendered = renderView(ready);
    fireEvent.click(screen.getByRole('button', { name: i18n.t('monitor.metadata.viewConfiguration') }));
    expect(screen.getByRole('dialog', { name: i18n.t('monitor.metadata.configuration') })).toBeInTheDocument();

    rendered.rerender(
      monitorDetailViewNode({
        ...ready,
        detail: {
          ...ready.detail,
          monitor: { ...ready.detail.monitor, id: 8, name: 'payments' }
        }
      })
    );

    expect(screen.queryByRole('dialog', { name: i18n.t('monitor.metadata.configuration') })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'payments' })).toBeInTheDocument();
  });

  it('keeps the monitor help guide available from detail', () => {
    renderView(ready);

    expect(screen.getByRole('link', { name: i18n.t('monitor.help') })).toHaveAttribute(
      'href',
      'https://hertzbeat.apache.org/docs/help/guide/'
    );
  });

  it.each([
    ['administrator', true, true],
    ['user', true, false],
    ['guest', false, false]
  ] as const)('shows only the admitted direct actions for %s detail access', (_role, canEdit, canDelete) => {
    renderView(
      {
        ...ready,
        detail: { ...ready.detail, grafanaDashboard: grafana(true, 'https://grafana.example/d/ops') }
      },
      { canEdit, canDeleteGrafanaDashboard: canDelete }
    );

    expect(screen.queryByRole('button', { name: i18n.t('common.edit') }) !== null).toBe(canEdit);
    expect(screen.queryByRole('button', { name: i18n.t('monitor.grafana.delete') }) !== null).toBe(canDelete);
    expect(screen.getByTitle(i18n.t('monitor.grafana.title'))).toBeInTheDocument();
  });

  it.each([
    null,
    grafana(false, 'https://grafana.example/d/ops'),
    grafana(true, ''),
    grafana(true, '/d/ops'),
    grafana(true, 'javascript:alert(1)'),
    grafana(true, 'data:text/html,unsafe')
  ])('does not render a dashboard for missing, disabled, or unsafe evidence', grafanaDashboard => {
    renderView({ ...ready, detail: { ...ready.detail, grafanaDashboard } });

    expect(screen.queryByTitle(i18n.t('monitor.grafana.title'))).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: i18n.t('monitor.grafana.title') })).not.toBeInTheDocument();
  });

  it('renders an enabled dashboard with a safe absolute URL and confirmed delete action', async () => {
    const deleteGrafanaDashboard = vi.fn();
    renderView(
      {
        ...ready,
        detail: { ...ready.detail, grafanaDashboard: grafana(true, 'https://grafana.example/d/ops?orgId=1') }
      },
      { deleteGrafanaDashboard }
    );

    expect(screen.getByTitle(i18n.t('monitor.grafana.title'))).toHaveAttribute(
      'src',
      'https://grafana.example/d/ops?orgId=1'
    );
    fireEvent.click(screen.getByRole('button', { name: i18n.t('monitor.grafana.delete') }));
    fireEvent.click(await screen.findByRole('button', { name: i18n.t('common.delete') }));
    await waitFor(() => expect(deleteGrafanaDashboard).toHaveBeenCalledOnce());
  });

  it('shows a generic dashboard deletion failure without exposing backend details', () => {
    renderView(
      {
        ...ready,
        detail: { ...ready.detail, grafanaDashboard: grafana(true, 'https://grafana.example/d/ops') }
      },
      { grafanaDeleteError: true }
    );

    expect(screen.getByText(i18n.t('monitor.grafana.deleteFailure'))).toBeInTheDocument();
    expect(screen.queryByText('private backend failure')).not.toBeInTheDocument();
  });
});

function grafana(enabled: boolean, url: string | null) {
  return {
    monitorId: 7,
    folderUid: null,
    slug: null,
    status: null,
    uid: null,
    url,
    version: null,
    enabled,
    template: null
  };
}

function renderView(
  detail: Parameters<typeof MonitorDetailView>[0]['state']['detail'],
  overrides: {
    canEdit?: boolean;
    canDeleteGrafanaDashboard?: boolean;
    deleteGrafanaDashboard?: () => Promise<void>;
    grafanaDeleteError?: boolean;
    refresh?: () => void;
    signalView?: ReactNode;
  } = {}
) {
  return render(monitorDetailViewNode(detail, overrides));
}

function monitorDetailViewNode(
  detail: Parameters<typeof MonitorDetailView>[0]['state']['detail'],
  overrides: {
    canEdit?: boolean;
    canDeleteGrafanaDashboard?: boolean;
    deleteGrafanaDashboard?: () => Promise<void>;
    grafanaDeleteError?: boolean;
    refresh?: () => void;
    signalView?: ReactNode;
  } = {}
) {
  return (
    <I18nextProvider i18n={i18n}>
      <MonitorDetailView
        state={{
          detail,
          returnTo: '/monitors',
          canEdit: overrides.canEdit ?? true,
          canDeleteGrafanaDashboard: overrides.canDeleteGrafanaDashboard ?? true,
          grafanaDeleting: false,
          grafanaDeleteError: overrides.grafanaDeleteError ?? false
        }}
        actions={{
          back: vi.fn(),
          edit: vi.fn(),
          refresh: overrides.refresh ?? vi.fn(),
          deleteGrafanaDashboard: overrides.deleteGrafanaDashboard ?? vi.fn()
        }}
        signalView={
          overrides.signalView ??
          (detail.kind === 'ready' ? (
            <output data-testid="metrics">{detail.detail.metrics?.length ?? 0}</output>
          ) : undefined)
        }
      />
    </I18nextProvider>
  );
}
