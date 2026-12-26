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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiMessageError } from '@/core/http/api-message';
import { EntityDetailNavigation } from '../components/entity-detail-navigation';
import { EntityMonitorSection } from '../components/entity-monitor-section';

const api = vi.hoisted(() => ({
  deleteEntity: vi.fn(),
  loadEntityDetail: vi.fn(),
  loadEntityIdentity: vi.fn(),
  loadEntityMonitors: vi.fn()
}));
const observations = vi.hoisted(() => ({ loadServiceObservation: vi.fn() }));
vi.mock('@/features/services', () => observations);
const modal = vi.hoisted(() => ({ confirm: vi.fn() }));
const session = vi.hoisted(() => ({ workspaceId: 'default', roles: ['USER'] }));
vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session }) }));
const capability = vi.hoisted(() => ({ useEntityCapabilities: vi.fn() }));
const signalController = vi.hoisted(() => ({
  useEntitySignalController: vi.fn(() => ({ state: undefined, refresh: vi.fn() }))
}));
vi.mock('../api/entity-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/entity-api')>()),
  ...api
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) => (options?.name ? `${key}:${options.name}` : key)
  })
}));
vi.mock('antd', async importOriginal => ({
  ...(await importOriginal<typeof import('antd')>()),
  App: { useApp: () => ({ modal }) }
}));
vi.mock('./use-entity-capabilities', () => capability);
vi.mock('./use-entity-signal-controller', () => signalController);

import { useEntityDetailController } from './use-entity-detail-controller';

const detail = {
  entity: { id: 7, type: 'service', name: 'checkout', displayName: 'Checkout API' },
  identities: [],
  monitorPreview: { items: [], total: 0, complete: true },
  relations: []
};
const monitorPage = {
  content: [{ id: 3, name: 'checkout-http', app: 'website', status: 2 }],
  totalElements: 75,
  totalPages: 2,
  number: 0,
  size: 50
};

describe('useEntityDetailController deletion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.roles = ['USER'];
    observations.loadServiceObservation.mockResolvedValue({ entity: { id: 7 } });
    api.loadEntityDetail.mockResolvedValue(detail);
    api.loadEntityIdentity.mockResolvedValue(detail.entity);
    api.loadEntityMonitors.mockResolvedValue(monitorPage);
    api.deleteEntity.mockResolvedValue(undefined);
    capability.useEntityCapabilities.mockReturnValue({ canWrite: true, canDelete: true });
  });
  afterEach(cleanup);

  it('offers monitor writers the regular picker from the binding section with the exact registered aliases', async () => {
    capability.useEntityCapabilities.mockReturnValue({ canWrite: false, canDelete: false });
    const record = '/entities/7?returnTo=%2Fentities%3Fsearch%3Dcheckout';
    api.loadEntityDetail.mockResolvedValue({
      ...detail,
      entity: { ...detail.entity, source: 'otel_resource', name: 'otel-internal', environment: 'catalog-only' },
      identities: [
        { identityType: 'derived', identityKey: 'service.name', identityValue: 'otel-internal' },
        { identityType: 'manual', identityKey: 'service.name', identityValue: 'Payments/API' },
        { identityType: 'manual', identityKey: 'service.namespace', identityValue: 'Shop' }
      ]
    });
    const routed = renderController(record);
    await waitFor(() => expect(routed.current().state.monitors.createPath).toBeTruthy());
    const link = new URL(routed.current().state.monitors.createPath!, 'https://hertzbeat.local');
    expect(link.pathname).toBe('/monitors/new');
    expect(Object.fromEntries(link.searchParams)).toEqual({
      from: 'catalog',
      returnTo: record + '#entity-monitors',
      serviceName: 'Payments/API',
      serviceNamespace: 'Shop'
    });
  });

  it.each(['service.name', 'service.namespace', 'deployment.environment.name'])(
    'withholds the handoff for conflicting registered %s values, even when one is primary',
    async key => {
      api.loadEntityDetail.mockResolvedValue({
        ...detail,
        identities: [
          { identityType: 'manual', identityKey: 'service.name', identityValue: 'Payments' },
          { identityType: 'manual', identityKey: key, identityValue: 'East', primaryIdentity: true },
          { identityType: 'manual', identityKey: key, identityValue: 'east' }
        ]
      });
      const routed = renderController('/entities/7');
      await waitFor(() => expect(routed.current().state.monitors.evidence.kind).toBe('ready'));
      expect(routed.current().state.monitors.createPath).toBeUndefined();
    }
  );

  it('keeps a guest outside contextual monitor creation even with an exact observed deployment', async () => {
    session.roles = ['GUEST'];
    const routed = renderController(
      '/entities/7?deployment=observed&serviceName=Payments&serviceNamespace=Shop&environment=test&start=1000&end=2000&timeZone=UTC'
    );
    await waitFor(() => expect(routed.current().state.monitors.evidence.kind).toBe('ready'));
    expect(routed.current().state.monitors.createPath).toBeUndefined();
  });

  it('links the empty bindings on an observed record to the type picker without selecting a template', async () => {
    const record =
      '/entities/7?deployment=observed&serviceName=Payments&environment=Stage&start=1000&end=2000&timeZone=UTC';
    api.loadEntityMonitors.mockResolvedValue({ ...monitorPage, content: [], totalPages: 0, totalElements: 0 });
    const routed = renderController(record, true);
    const section = within(await screen.findByRole('region', { name: 'entity.sections.monitors' }));
    expect(await section.findByText('entity.missing.monitors')).toBeInTheDocument();
    const target = new URL(
      (await section.findByRole('link', { name: 'catalogMonitor.create' })).getAttribute('href')!,
      'https://hertzbeat.local'
    );
    expect(target.pathname).toBe('/monitors/new');
    expect(target.searchParams.get('returnTo')).toBe(record + '#entity-monitors');
    expect(target.searchParams.has('app')).toBe(false);
    const button = section.getByRole('link', { name: 'catalogMonitor.create' });
    expect(button).toHaveClass('ant-btn-variant-outlined');
    button.focus();
    expect(button).toHaveFocus();
    act(() => button.click());
    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/monitors/new'));
  });

  it.each([{ entity: { id: 12 } }, { entity: null, registrationDetached: true }, null])(
    'withholds creation when the observed deployment no longer resolves to this record',
    async row => {
      const pending = deferred<unknown>();
      observations.loadServiceObservation.mockReturnValue(pending.promise);
      const record = '/entities/7?deployment=observed&serviceName=Payments&start=1000&end=2000&timeZone=UTC';
      const routed = renderController(record);
      await waitFor(() =>
        expect(observations.loadServiceObservation).toHaveBeenCalledWith(
          expect.objectContaining({ serviceName: 'Payments', observed: true }),
          'default',
          expect.any(AbortSignal)
        )
      );
      expect(routed.current().state.monitors.createPath).toBeUndefined();
      await act(() => {
        pending.resolve(row);
        return pending.promise.then(() => undefined);
      });
      expect(routed.current().state.monitors.createPath).toBeUndefined();
    }
  );

  it('focuses the binding chapter when a linked record finishes loading', async () => {
    const pending = deferred<typeof detail>();
    api.loadEntityDetail.mockReturnValue(pending.promise);
    renderController('/entities/7#entity-monitors', true);
    expect(document.getElementById('entity-monitors')).toBeNull();
    act(() => pending.resolve(detail));
    expect(await screen.findByRole('group', { name: 'entity.sections.monitors' })).toHaveFocus();
  });

  it('shows reported binding states and restores the pending filter after the picker', async () => {
    const rows = [
      { id: 1, name: 'first probe', app: 'website', status: 3 },
      { id: 2, name: 'online probe', app: 'website', status: 1 },
      { id: 3, name: 'unreported probe', app: 'website' }
    ];
    api.loadEntityMonitors.mockImplementation((_id: number, { status }: { status?: number }) => {
      const content = status === undefined ? rows : rows.filter(row => row.status === status);
      return Promise.resolve({ ...monitorPage, content, totalElements: content.length, totalPages: 1 });
    });
    const routed = renderController(
      '/entities/7?deployment=observed&serviceName=Payments&start=1000&end=2000&timeZone=UTC#entity-monitors',
      true
    );
    expect(await screen.findByText('first probe')).toBeVisible();
    expect(screen.getByText('monitor.status.pending')).toHaveClass('ant-tag-gold');
    expect(screen.getByText('monitor.status.available')).toHaveClass('ant-tag-green');
    expect(screen.getByText('monitor.status.unknown')).toBeVisible();

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'monitor.status.label' }));
    fireEvent.click(await screen.findByText('monitor.status.pending', { selector: '.ant-select-item-option-content' }));
    await waitFor(() => expect(screen.queryByText('online probe')).not.toBeInTheDocument());
    fireEvent.click(await screen.findByRole('link', { name: 'catalogMonitor.create' }));
    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/monitors/new'));
    const origin = new URLSearchParams(routed.router.state.location.search).get('returnTo')!;
    api.loadEntityMonitors.mockClear();
    await act(() => routed.router.navigate(origin));
    expect(await screen.findByText('first probe')).toBeVisible();
    expect(api.loadEntityMonitors).toHaveBeenCalledWith(
      7,
      { status: 3, pageIndex: 0, pageSize: 50 },
      expect.any(AbortSignal)
    );
    expect(routed.router.state.location.hash).toBe('#entity-monitors');
  });

  it('restores the selected binding filters and page with the original catalog return and anchor', async () => {
    const record = '/entities/7?returnTo=%2Fentities%3Fsearch%3Dpay#entity-monitors';
    api.loadEntityDetail.mockResolvedValue({
      ...detail,
      identities: [{ identityType: 'manual', identityKey: 'service.name', identityValue: 'Payments' }]
    });
    const routed = renderController(record);
    await waitFor(() => expect(routed.current().state.monitors.createPath).toBeTruthy());
    act(() => routed.current().actions.changeMonitorFilters({ status: 0, app: ' website ' }));
    await waitFor(() => expect(routed.current().state.monitors.query.app).toBe('website'));
    act(() => routed.current().actions.changeMonitorPage(1));
    const scope = { status: 0, app: 'website', pageIndex: 1, pageSize: 50 };
    await waitFor(() => {
      expect(routed.current().state.monitors.query).toEqual(scope);
      expect(routed.current().state.monitors.createPath).toBeTruthy();
    });
    await act(() => routed.router.navigate(routed.current().state.monitors.createPath!));
    const origin = new URLSearchParams(routed.router.state.location.search).get('returnTo')!;
    api.loadEntityMonitors.mockClear();
    await act(() => routed.router.navigate(origin));
    expect(routed.router.state.location.hash).toBe('#entity-monitors');
    expect(new URLSearchParams(routed.router.state.location.search).get('returnTo')).toBe('/entities?search=pay');
    await waitFor(() => expect(api.loadEntityMonitors).toHaveBeenCalledWith(7, scope, expect.any(AbortSignal)));
  });

  it('uses the display name in a precise confirmation and cancellation performs zero writes', async () => {
    const routed = renderController('/entities/7?returnTo=%2Fentities%3Fsearch%3Dcheckout');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.remove());

    expect(modal.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'entity.delete.title:Checkout API',
        content: 'entity.delete.description',
        okButtonProps: { danger: true }
      })
    );
    expect(api.deleteEntity).not.toHaveBeenCalled();
  });

  it('does not admit delete when the current session lacks delete permission', async () => {
    capability.useEntityCapabilities.mockReturnValue({ canWrite: true, canDelete: false });
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.remove());

    expect(routed.current().state.canDelete).toBe(false);
    expect(modal.confirm).not.toHaveBeenCalled();
    expect(api.deleteEntity).not.toHaveBeenCalled();
  });

  it('does not navigate to write routes without write permission', async () => {
    capability.useEntityCapabilities.mockReturnValue({ canWrite: false, canDelete: false });
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));

    act(() => routed.current().actions.edit());
    act(() => routed.current().actions.definition());
    act(() => routed.current().actions.nextAction('complete_runbook'));

    expect(routed.router.state.location.pathname).toBe('/entities/7');
  });

  it('opens focused topology for a ready entity without write or delete permission', async () => {
    capability.useEntityCapabilities.mockReturnValue({ canWrite: false, canDelete: false });
    api.loadEntityDetail.mockResolvedValueOnce({
      ...detail,
      entity: { ...detail.entity, environment: 'prod' }
    });
    const routed = renderController('/entities/7?returnTo=%2Fentities%3Fsearch%3Dcheckout');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));

    act(() => routed.current().actions.topology());

    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/topology'));
    expect(routed.router.state.location.search).toBe(
      '?focusEntityId=7&depth=2&environment=prod&sourceKind=entity-relation'
    );
  });

  it('round-trips through the exact sanitized topology return context', async () => {
    const returnTo =
      '/topology?focusEntityId=9&depth=1&environment=stage&sourceKind=otel&start=1000&end=2000' +
      '&relationType=calls&hideInternal=true&pageIndex=3&pageSize=50';
    const routed = renderController(`/entities/7?returnTo=${encodeURIComponent(returnTo)}`);
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));

    act(() => routed.current().actions.topology());

    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/topology'));
    expect(`${routed.router.state.location.pathname}${routed.router.state.location.search}`).toBe(returnTo);

    await act(() => routed.router.navigate(-1));
    expect(routed.router.state.location.pathname).toBe('/entities/7');
    expect(new URLSearchParams(routed.router.state.location.search).get('returnTo')).toBe(returnTo);
  });

  it('round-trips through the exact sanitized alert return context', async () => {
    const returnTo = '/alerts?status=firing&pageIndex=0&pageSize=8&password=private#selection';
    const routed = renderController(`/entities/7?returnTo=${encodeURIComponent(returnTo)}`);
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));

    act(() => routed.current().actions.back());

    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/alerts'));
    expect(`${routed.router.state.location.pathname}${routed.router.state.location.search}`).toBe(
      '/alerts?status=firing&pageIndex=0&pageSize=8'
    );
  });

  it('retires an open delete confirmation when the session loses permission', async () => {
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.remove());
    const confirmation = modal.confirm.mock.calls[0]?.[0] as { onOk?: () => Promise<unknown> } | undefined;

    capability.useEntityCapabilities.mockReturnValue({ canWrite: true, canDelete: false });
    await act(() => routed.router.navigate('/entities/7?role=changed'));
    await act(async () => {
      await expect(confirmation?.onOk?.()).resolves.toBeUndefined();
    });

    expect(routed.current().state.canDelete).toBe(false);
    expect(api.deleteEntity).not.toHaveBeenCalled();
  });

  it('keeps the new route when an admitted deletion completes after leaving the detail', async () => {
    const completion = deferred<void>();
    api.deleteEntity.mockReturnValue(completion.promise);
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.remove());
    const confirmation = modal.confirm.mock.calls[0]?.[0] as { onOk: () => Promise<unknown> };
    let pending!: Promise<unknown>;
    act(() => {
      pending = confirmation.onOk();
    });
    await waitFor(() => expect(api.deleteEntity).toHaveBeenCalledWith(7));
    await act(() => routed.router.navigate('/alerts'));
    await act(async () => {
      completion.resolve();
      await pending;
    });
    expect(routed.router.state.location.pathname).toBe('/alerts');
  });

  it('retires old confirmation callbacks across route exit and return to the same entity', async () => {
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.remove());
    const confirmation = modal.confirm.mock.calls[0]?.[0] as { onOk: () => Promise<unknown> };
    await act(() => routed.router.navigate('/entities/8'));
    await act(() => routed.router.navigate('/entities/7'));
    await act(() => confirmation.onOk());
    expect(api.deleteEntity).not.toHaveBeenCalled();
  });

  it('retires an outstanding confirmation when the detail route unmounts', async () => {
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.remove());
    const confirmation = modal.confirm.mock.calls[0]?.[0] as { onOk: () => Promise<unknown> };
    await act(() => routed.router.navigate('/alerts'));
    await act(() => confirmation.onOk());
    expect(api.deleteEntity).not.toHaveBeenCalled();
  });

  it('refreshes detail through its owned query key without clearing ready evidence', async () => {
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.refresh());

    await waitFor(() => expect(api.loadEntityDetail).toHaveBeenCalledTimes(2));
    expect(routed.current().state.evidence.kind).toBe('ready');
  });

  it('returns to the exact safe topology query context', async () => {
    const returnTo =
      '/topology?focusEntityId=7&depth=2&environment=prod&sourceKind=otel&relationType=calls' +
      '&hideInternal=true&pageIndex=3&pageSize=50&token=private';
    const routed = renderController(`/entities/7?returnTo=${encodeURIComponent(returnTo)}`);
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));

    act(() => routed.current().actions.back());

    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/topology'));
    expect(routed.router.state.location.search).toBe(
      '?focusEntityId=7&depth=2&environment=prod&sourceKind=otel&relationType=calls' +
        '&hideInternal=true&pageIndex=3&pageSize=50'
    );
    expect(routed.router.state.location.search).not.toContain('private');
  });

  it('navigates a recommended action through the allowlisted handoff adapter', async () => {
    api.loadEntityDetail.mockResolvedValueOnce({
      ...detail,
      responseHandoffs: {
        alerts: {
          search: 'checkout',
          status: 'firing',
          severity: 'critical',
          serviceName: 'checkout',
          environment: 'prod'
        }
      }
    });
    const routed = renderController('/entities/7?returnTo=%2Fentities%3Fsearch%3Dcheckout');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));

    act(() => routed.current().actions.nextAction('review_alerts'));

    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/alerts'));
    expect(routed.router.state.location.search).toBe(
      '?pageIndex=0&pageSize=8&search=checkout&status=firing&severity=critical&serviceName=checkout&environment=prod'
    );
  });

  it('loads page zero from the operational endpoint and owns next, previous, and normalized filters', async () => {
    api.loadEntityMonitors.mockImplementation((_id: number, query: { pageIndex: number }) =>
      Promise.resolve({ ...monitorPage, number: query.pageIndex })
    );
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.monitors.evidence.kind).toBe('ready'));
    expect(api.loadEntityMonitors).toHaveBeenLastCalledWith(7, { pageIndex: 0, pageSize: 50 }, expect.any(AbortSignal));

    act(() => routed.current().actions.changeMonitorPage(1));
    await waitFor(() =>
      expect(api.loadEntityMonitors).toHaveBeenLastCalledWith(
        7,
        { pageIndex: 1, pageSize: 50 },
        expect.any(AbortSignal)
      )
    );
    act(() => routed.current().actions.changeMonitorPage(0));
    await waitFor(() => expect(routed.current().state.monitors.query.pageIndex).toBe(0));

    act(() => routed.current().actions.changeMonitorFilters({ status: 2, app: ' website ' }));
    await waitFor(() =>
      expect(api.loadEntityMonitors).toHaveBeenLastCalledWith(
        7,
        { status: 2, app: 'website', pageIndex: 0, pageSize: 50 },
        expect.any(AbortSignal)
      )
    );
    act(() => routed.current().actions.changeMonitorFilters({ app: '   ' }));
    await waitFor(() => expect(routed.current().state.monitors.query).toEqual({ pageIndex: 0, pageSize: 50 }));
  });

  it('keeps detail ready when the monitor section alone is forbidden', async () => {
    api.loadEntityMonitors.mockRejectedValueOnce(new ApiMessageError('private monitor detail', { status: 403 }));
    const routed = renderController('/entities/7');

    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    await waitFor(() => expect(routed.current().state.monitors.evidence.kind).toBe('permission'));
    expect(JSON.stringify(routed.current().state)).not.toContain('private');
  });

  it('keeps source-backed entity identity usable when telemetry detail is unavailable', async () => {
    api.loadEntityDetail.mockRejectedValueOnce(
      new ApiMessageError('private telemetry storage unavailable', { status: 503 })
    );
    api.loadEntityIdentity.mockResolvedValueOnce({
      ...detail.entity,
      environment: 'prod',
      owner: 'payments-sre'
    });
    const routed = renderController('/entities/7');

    await waitFor(() => expect(routed.current().state.evidence).toMatchObject({ kind: 'degraded' }));
    expect(routed.current().state.evidence).toEqual({
      kind: 'degraded',
      entity: { ...detail.entity, environment: 'prod', owner: 'payments-sre' },
      unavailable: 'telemetry'
    });
    expect(api.loadEntityIdentity).toHaveBeenCalledWith(7, expect.any(AbortSignal));
    expect(signalController.useEntitySignalController).toHaveBeenLastCalledWith({
      ...detail.entity,
      environment: 'prod',
      owner: 'payments-sre'
    });
    expect(JSON.stringify(routed.current().state)).not.toContain('private telemetry');
  });

  it('cancels an old entity scope and never publishes its late detail', async () => {
    const old = deferred<typeof detail>();
    const next = deferred<typeof detail>();
    api.loadEntityDetail.mockImplementation((id: number, signal: AbortSignal) => {
      if (id === 7) {
        signal.addEventListener('abort', () => old.resolve(detail));
        return old.promise;
      }
      return next.promise;
    });
    const routed = renderController('/entities/7');
    await waitFor(() => expect(api.loadEntityDetail).toHaveBeenCalledTimes(1));

    await act(() => routed.router.navigate('/entities/8'));
    next.resolve({ ...detail, entity: { ...detail.entity, id: 8, name: 'payments' } });
    await waitFor(() => expect(readyEntityName(routed.current())).toBe('payments'));
    expect(api.loadEntityDetail.mock.calls[0]?.[1]).toMatchObject({ aborted: true });
  });

  it('resets monitor paging synchronously by entity scope and retires the old monitor request', async () => {
    const old = deferred<typeof monitorPage>();
    const next = deferred<typeof monitorPage>();
    api.loadEntityMonitors.mockImplementation((id: number) => (id === 7 ? old.promise : next.promise));
    const routed = renderController('/entities/7');
    await waitFor(() => expect(api.loadEntityMonitors).toHaveBeenCalledTimes(1));
    act(() => routed.current().actions.changeMonitorPage(1));
    await waitFor(() => expect(api.loadEntityMonitors).toHaveBeenCalledTimes(2));
    const oldPageSignal = api.loadEntityMonitors.mock.calls[1]?.[2] as AbortSignal;

    await act(() => routed.router.navigate('/entities/8'));
    expect(routed.current().state.monitors.query.pageIndex).toBe(0);
    next.resolve({ ...monitorPage, content: [{ id: 8, name: 'payments', app: 'website', status: 1 }] });
    await waitFor(() => expect(readyMonitorName(routed.current())).toBe('payments'));
    expect(oldPageSignal.aborted).toBe(true);
    old.resolve({
      ...monitorPage,
      number: 1,
      content: [{ id: 7, name: 'late-checkout', app: 'website', status: 2 }]
    });
    expect(readyMonitorName(routed.current())).toBe('payments');
  });

  it('does not resurrect an old entity page when navigation returns to that entity', async () => {
    api.loadEntityMonitors.mockImplementation((_id: number, query: { pageIndex: number }) =>
      Promise.resolve({ ...monitorPage, number: query.pageIndex })
    );
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.monitors.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.changeMonitorPage(1));
    await waitFor(() => expect(routed.current().state.monitors.query.pageIndex).toBe(1));

    await act(() => routed.router.navigate('/entities/8'));
    expect(routed.current().state.monitors.query.pageIndex).toBe(0);
    await act(() => routed.router.navigate('/entities/7'));
    expect(routed.current().state.monitors.query.pageIndex).toBe(0);
  });

  it('prevents pending double submit, invalidates entity caches, and returns safely after success', async () => {
    const pending = deferred<void>();
    api.deleteEntity.mockReturnValue(pending.promise);
    const routed = renderController('/entities/7?returnTo=%2Fentities%3Fsearch%3Dcheckout');
    const invalidate = vi.spyOn(routed.client, 'invalidateQueries');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.remove());
    const confirmation = modal.confirm.mock.calls[0]?.[0] as { onOk?: () => unknown } | undefined;
    act(() => {
      void confirmation?.onOk?.();
      void confirmation?.onOk?.();
    });

    await waitFor(() => expect(routed.current().state.deleting).toBe(true));
    expect(api.deleteEntity).toHaveBeenCalledTimes(1);
    pending.resolve();
    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/entities'));
    expect(new URLSearchParams(routed.router.state.location.search).get('search')).toBe('checkout');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['entities', 'list'], refetchType: 'none' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['entities', 'detail', 7], refetchType: 'none' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['entities', 'editor', 7], refetchType: 'none' });
  });

  it.each([
    [new ApiMessageError('private permission detail', { status: 403 }), 'permission'],
    [new ApiMessageError('private validation detail', { status: 409 }), 'validation'],
    [new ApiMessageError('private unavailable detail', { status: 503 }), 'unavailable'],
    [new Error('private generic detail'), 'error']
  ] as const)('publishes only the redacted %s failure class', async (failure, expected) => {
    api.deleteEntity.mockRejectedValueOnce(failure);
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.remove());
    const confirmation = modal.confirm.mock.calls[0]?.[0] as { onOk?: () => Promise<unknown> } | undefined;
    await act(async () => {
      await expect(confirmation?.onOk?.()).resolves.toBeUndefined();
    });
    await waitFor(() => expect(routed.current().state.deleteFailure).toBe(expected));
    expect(JSON.stringify(routed.current().state)).not.toContain('private');
    expect(routed.router.state.location.pathname).toBe('/entities/7');
  });

  it('treats an already deleted resource as successful convergence', async () => {
    api.deleteEntity.mockRejectedValueOnce(new ApiMessageError('private missing detail', { status: 404 }));
    const routed = renderController('/entities/7?returnTo=%2Fentities');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.remove());
    const confirmation = modal.confirm.mock.calls[0]?.[0] as { onOk?: () => Promise<unknown> } | undefined;
    await act(async () => {
      await expect(confirmation?.onOk?.()).resolves.toBeUndefined();
    });
    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/entities'));
  });

  it('opens the matched noise-control destination with entity ownership', async () => {
    api.loadEntityDetail.mockResolvedValueOnce({
      ...detail,
      noiseControls: {
        activeSilenceCount: 1,
        matchingInhibitCount: 0,
        activeSilences: [{ id: 31, name: 'Maintenance', type: 'silence', global: false, matchedLabels: [] }],
        matchingInhibits: [],
        possibleAlertSuppression: true
      }
    });
    const routed = renderController('/entities/7');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.manageNoiseControls('silence'));

    await waitFor(() => expect(routed.router.state.location.pathname).toBe('/alerts/silences'));
    expect(routed.router.state.location.search).toContain('entityId=7');
    expect(routed.router.state.location.search).toContain('matchingRuleIds=31');
  });
});

function renderController(entry: string, showBindings = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  let controller: ReturnType<typeof useEntityDetailController> | undefined;
  function Probe() {
    controller = useEntityDetailController();
    return showBindings && controller.state.evidence.kind === 'ready' ? (
      <>
        <EntityDetailNavigation chapters={[{ id: 'entity-monitors', label: 'entity.sections.monitors' }]} />
        <EntityMonitorSection state={controller.state.monitors} actions={controller.actions} />
      </>
    ) : null;
  }
  const router = createMemoryRouter(
    [
      {
        path: '/entities/:entityId',
        element: (
          <QueryClientProvider client={client}>
            <Probe />
          </QueryClientProvider>
        )
      },
      { path: '/entities/:entityId/edit', element: <div /> },
      { path: '/monitors/new', element: null },
      { path: '/entities', element: null },
      { path: '/topology', element: null },
      { path: '/alerts', element: null },
      { path: '/alerts/silences', element: null }
    ],
    { initialEntries: [entry] }
  );
  render(<RouterProvider router={router} />);
  return {
    client,
    router,
    current: () => {
      if (!controller) throw new Error('controller not mounted');
      return controller;
    }
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(complete => {
    resolve = complete;
  });
  return { promise, resolve };
}

function readyEntityName(controller: ReturnType<typeof useEntityDetailController>) {
  return controller.state.evidence.kind === 'ready' ? controller.state.evidence.detail.entity.name : undefined;
}

function readyMonitorName(controller: ReturnType<typeof useEntityDetailController>) {
  const evidence = controller.state.monitors.evidence;
  return evidence.kind === 'ready' ? evidence.records[0]?.name : undefined;
}
