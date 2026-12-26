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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutEffect, type ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiMessageError } from '@/core/http/api-message';
import { EntityDetailView } from '@/features/entity/components/entity-detail-view';
import { useEntityDetailController } from '@/features/entity/controller/use-entity-detail-controller';
import { entityQueryKeys } from '@/features/entity/queries';
import { applicationRoutePaths, buildMonitorCreatePath } from '@/shared/navigation/app-paths';
import { servicesQueryKeys } from '@/features/services/controller/services-query-keys';
import { MonitorContractError } from '../model/monitor-contract';
import { MonitorEditorFormView } from '../components/monitor-editor-form-view';

const api = vi.hoisted(() => ({
  detectMonitor: vi.fn(),
  loadMonitorAppGuidance: vi.fn(),
  loadMonitorApps: vi.fn(),
  loadMonitorCollectors: vi.fn(),
  loadMonitorDetail: vi.fn(),
  loadMonitorParamDefines: vi.fn(),
  saveMonitor: vi.fn()
}));
const notify = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({ session: { workspaceId: 'default', roles: ['ADMIN'] } })
}));
const catalogReads = vi.hoisted(() => ({
  loadServiceObservation: vi.fn(),
  loadEntityDetail: vi.fn(),
  loadEntityMonitors: vi.fn()
}));
vi.mock('@/features/services', () => ({ loadServiceObservation: catalogReads.loadServiceObservation }));
vi.mock('@/features/entity/api/entity-api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/entity/api/entity-api')>()),
  loadEntityDetail: catalogReads.loadEntityDetail,
  loadEntityMonitors: catalogReads.loadEntityMonitors
}));
const runtime = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('@/features/settings', () => ({ loadLabelSuggestions: () => Promise.resolve({ keys: [], valuesByKey: {} }) }));
vi.mock('../api/monitor-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/monitor-api')>()),
  ...api
}));
vi.mock('antd', async importOriginal => ({
  ...(await importOriginal<typeof import('antd')>()),
  App: { useApp: () => ({ message: notify, modal: { confirm: vi.fn(() => ({ destroy: vi.fn() })) } }) }
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: runtime.locale, resolvedLanguage: runtime.locale }
  })
}));

import { useMonitorEditorController } from './use-monitor-editor-controller';
import { monitorQueryKeys } from './monitor-query-keys';

const detail = {
  monitor: {
    id: 7,
    jobId: 9,
    app: 'website',
    name: 'home',
    instance: 'home',
    status: 0,
    type: 0,
    intervals: 60,
    scheduleType: 'interval',
    cronExpression: null,
    scrape: 'static',
    labels: null,
    annotations: null,
    description: null
  },
  collector: null,
  params: [],
  grafanaDashboard: null,
  metrics: []
};

const headersDefine = {
  id: null,
  app: 'website',
  field: 'headers',
  name: { 'en-US': 'Headers' },
  type: 'key-value',
  required: false,
  defaultValue: null,
  placeholder: null,
  range: null,
  limit: null,
  options: null,
  keyAlias: null,
  valueAlias: null,
  depend: null,
  hide: false
};

describe('useMonitorEditorController', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    runtime.locale = 'en';
    catalogReads.loadServiceObservation.mockResolvedValue({ entity: { id: 7 } });
    catalogReads.loadEntityDetail.mockImplementation((id: number) =>
      Promise.resolve({
        entity: { id, type: 'service', name: 'otel-internal', source: 'otel_resource' },
        identities: [
          { identityType: 'manual', identityKey: 'service.name', identityValue: id === 7 ? 'Payments' : 'Cart' }
        ]
      })
    );
    api.loadMonitorApps.mockResolvedValue([{ value: 'website', label: 'Website' }]);
    api.loadMonitorCollectors.mockResolvedValue([{ name: 'collector-a', online: true }]);
    api.loadMonitorDetail.mockResolvedValue(detail);
    api.loadMonitorAppGuidance.mockResolvedValue({ help: null, helpUrl: null });
    api.loadMonitorParamDefines.mockResolvedValue([]);
    api.detectMonitor.mockResolvedValue(undefined);
    api.saveMonitor.mockResolvedValue(undefined);
  });
  afterEach(cleanup);

  it('opens the type picker, shows editable deployment labels, and submits the edited draft back to its record', async () => {
    const record =
      '/entities/7?deployment=observed&serviceName=Payments%2FAPI&serviceNamespace=Shop&environment=Stage&start=1000&end=2000&timeZone=UTC&returnTo=%2Fentities%3Fsearch%3Dpay#entity-monitors';
    api.loadMonitorApps.mockResolvedValue([{ value: 'website', label: 'Website', category: 'service' }]);
    api.loadMonitorParamDefines.mockResolvedValue([
      { ...headersDefine, type: 'host', field: 'host', name: { 'en-US': 'Target Host' }, required: true },
      { ...headersDefine, field: 'labels', name: { 'en-US': 'Template labels' }, defaultValue: '{"region":"west"}' }
    ]);
    const routed = renderController(
      'new',
      `/monitors/new?${new URLSearchParams({ from: 'catalog', returnTo: record })}`,
      true
    );
    const picker = await screen.findByRole('dialog');
    fireEvent.click(within(picker).getByRole('button', { name: 'Website' }));
    const labels = within(await screen.findByRole('group', { name: 'monitor.editor.labels' }));
    for (const value of [
      'service.name',
      'Payments/API',
      'service.namespace',
      'Shop',
      'deployment.environment.name',
      'Stage'
    ])
      expect(labels.getByDisplayValue(value)).toBeVisible();
    expect(routed.current().state.draft?.monitor.instance).toBe('');
    const connection = within(screen.getByRole('region', { name: 'monitor.editor.connection' }));
    expect(within(connection.getByRole('group', { name: 'Template labels' })).getByDisplayValue('west')).toBeVisible();
    expect(connection.getByText('catalogMonitor.probeAddress')).toBeVisible();
    const host = connection.getByRole('textbox', { name: 'Target Host' });
    expect(host).toHaveValue('');
    expect(api.detectMonitor).not.toHaveBeenCalled();
    expect(api.saveMonitor).not.toHaveBeenCalled();

    fireEvent.change(labels.getByDisplayValue('Stage'), { target: { value: 'Canary' } });
    const namespaceRow = labels.getByDisplayValue('service.namespace').closest('.ant-space')!;
    fireEvent.click(within(namespaceRow as HTMLElement).getByRole('button', { name: 'monitor.editor.map.remove' }));
    fireEvent.change(screen.getByLabelText('monitor.name'), { target: { value: 'payment check' } });
    fireEvent.change(host, { target: { value: 'operator-selected.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await waitFor(() => expect(api.saveMonitor).toHaveBeenCalledOnce());
    const payload = api.saveMonitor.mock.calls[0]![1];
    expect(payload.monitor.labels).toEqual({ 'service.name': 'Payments/API', 'deployment.environment.name': 'Canary' });
    expect(payload.params).toEqual([
      expect.objectContaining({ field: 'host', paramValue: 'operator-selected.invalid' }),
      expect.objectContaining({ field: 'labels', paramValue: '{"region":"west"}' })
    ]);
    await waitFor(() => {
      const { pathname, search, hash } = routed.router.state.location;
      expect(pathname + search + hash).toBe(record);
    });
  });

  it.each(['', '&app=website&scrape=static'])(
    'returns to the telemetry wizard when cancelling creation %s',
    async suffix => {
      const origin = applicationRoutePaths.instrumentation;
      const routed = renderController('new', buildMonitorCreatePath({ returnTo: origin }) + suffix);
      await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
      act(() => routed.current().actions.cancel());
      expect(routed.router.state.location).toMatchObject({ pathname: origin, search: '', hash: '' });
      expect(api.detectMonitor).not.toHaveBeenCalled();
      expect(api.saveMonitor).not.toHaveBeenCalled();
    }
  );

  it('returns directly from the picker without detecting or saving', async () => {
    const record = '/entities/7?returnTo=%2Fentities%3Fsearch%3Dpay';
    const routed = renderController(
      'new',
      `/monitors/new?${new URLSearchParams({ from: 'catalog', serviceName: 'Payments', returnTo: record })}`
    );
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    act(() => routed.current().actions.cancel());
    expect(routed.router.state.location.pathname + routed.router.state.location.search).toBe(record);
    expect(api.detectMonitor).not.toHaveBeenCalled();
    expect(api.saveMonitor).not.toHaveBeenCalled();
  });

  it('rereads fresh bindings and health on return and expires the filtered catalog and performance pages on acknowledgement', async () => {
    const record =
      '/entities/7?deployment=observed&serviceName=Payments&serviceNamespace=Shop&start=1000&end=2000&timeZone=UTC&monitorApp=website&monitorStatus=1&returnTo=%2Fobservability%2Fservices%3Fsearch%3Dpay#entity-monitors';
    const routed = renderController(
      'new',
      `/monitors/new?${new URLSearchParams({ from: 'catalog', returnTo: record, app: 'website' })}`,
      false,
      <ReturnedRecord />
    );
    routed.client.setDefaultOptions({ queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: false } });
    const entity = { id: 7, type: 'service', name: 'Payments' };
    const cached = {
      entity,
      identities: [],
      relations: [],
      monitorPreview: { items: [], total: 0, complete: true },
      status: { reason: 'previous reading' }
    };
    const query = { app: 'website', status: 1, pageIndex: 0, pageSize: 50 } as const;
    routed.client.setQueryData(entityQueryKeys.detail(7), { kind: 'ready', detail: cached });
    routed.client.setQueryData(entityQueryKeys.monitors(7, query), { content: [], totalElements: 0 });
    const otherPage = entityQueryKeys.monitors(7, { ...query, pageIndex: 1 });
    const entityList = entityQueryKeys.list('search=pay&type=service');
    const ranking = servicesQueryKeys.evidence('performance', { search: 'pay', start: 1000, end: 2000 }, 1);
    const unrelated = entityQueryKeys.monitors(8, query);
    for (const key of [otherPage, entityList, ranking, unrelated]) routed.client.setQueryData(key, 'before');
    catalogReads.loadEntityDetail.mockResolvedValue({ ...cached, status: { reason: 'new reading' } });
    catalogReads.loadEntityMonitors.mockResolvedValue({
      content: [{ id: 4, name: 'operator check', app: 'website', status: 1 }],
      totalElements: 1
    });
    const acknowledged = deferred<void>();
    api.saveMonitor.mockReturnValue(acknowledged.promise);
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'operator check' }));
    let saving: Promise<void>;
    act(() => {
      saving = routed.current().actions.save();
    });
    await waitFor(() => expect(api.saveMonitor).toHaveBeenCalledOnce());
    expect(routed.client.getQueryState(ranking)?.isInvalidated).toBe(false);
    expect(catalogReads.loadEntityMonitors).not.toHaveBeenCalled();
    await act(async () => {
      acknowledged.resolve();
      await saving;
    });
    expect(await screen.findByRole('link', { name: 'operator check' })).toBeVisible();
    expect(catalogReads.loadEntityDetail).toHaveBeenCalledWith(7, expect.any(AbortSignal));
    expect(catalogReads.loadEntityMonitors).toHaveBeenCalledWith(7, query, expect.any(AbortSignal));
    const { pathname, search, hash } = routed.router.state.location;
    expect(pathname + search + hash).toBe(record);
    expect(screen.getByRole('group', { name: 'entity.sections.monitors' })).toHaveFocus();
    expect(await screen.findByText('new reading')).toBeVisible();
    for (const key of [otherPage, entityList, ranking]) {
      expect(await routed.client.fetchQuery({ queryKey: key, queryFn: () => 'after' })).toBe('after');
    }
    expect(await routed.client.fetchQuery({ queryKey: unrelated, queryFn: () => 'after' })).toBe('before');
  });

  it('isolates label edits between catalog records and standalone drafts using the same template', async () => {
    const catalogPath = (id: number, serviceName: string) =>
      `/monitors/new?${new URLSearchParams({ from: 'catalog', returnTo: '/entities/' + id, serviceName, app: 'website' })}`;
    const routed = renderController('new', catalogPath(7, 'Payments'));
    await waitFor(() => expect(routed.current().state.draft?.monitor.labels).toEqual({ 'service.name': 'Payments' }));
    act(() => routed.current().actions.updateMonitor({ labels: { custom: 'keep' } }));
    act(() => routed.current().actions.changeSource({ scrape: 'http_sd' }));
    await waitFor(() => expect(routed.current().state.draft?.monitor.scrape).toBe('http_sd'));
    expect(routed.current().state.draft?.monitor.labels).toEqual({ custom: 'keep' });
    await act(() => routed.router.navigate(catalogPath(8, 'Cart')));
    await waitFor(() => expect(routed.current().state.draft?.monitor.labels).toEqual({ 'service.name': 'Cart' }));
    await act(() => routed.router.navigate('/monitors/new?app=website'));
    expect(routed.current().state.draft?.monitor.labels).toBeUndefined();
  });

  it('carries deliberate label edits and removals to another chosen template without carrying its connection', async () => {
    api.loadMonitorApps.mockResolvedValue([
      { value: 'website', label: 'Website' },
      { value: 'mysql', label: 'MySQL' }
    ]);
    api.loadMonitorParamDefines.mockImplementation((app: string) =>
      Promise.resolve([
        { ...headersDefine, app, type: 'host', field: 'host' },
        { ...headersDefine, app, field: 'labels', defaultValue: JSON.stringify({ template: app }) }
      ])
    );
    const record =
      '/entities/7?deployment=observed&serviceName=Payments&serviceNamespace=Shop&environment=Stage&start=1000&end=2000&timeZone=UTC';
    const route = `/monitors/new?${new URLSearchParams({ from: 'catalog', returnTo: record, app: 'website' })}`;
    const routed = renderController('new', route);
    await waitFor(() => expect(routed.current().state.draft?.monitor.app).toBe('website'));
    const labels = { 'service.name': 'Payments', 'deployment.environment.name': 'Canary', owner: 'SRE' };
    act(() => routed.current().actions.updateMonitor({ labels }));
    act(() => routed.current().actions.updateParam('host', 'operator-selected.invalid'));
    act(() => routed.current().actions.changeSource({ app: 'mysql', scrape: 'static' }));
    await waitFor(() => expect(routed.current().state.draft?.monitor.app).toBe('mysql'));
    expect(routed.current().state.draft?.monitor.labels).toEqual(labels);
    expect(routed.current().state.draft?.params).toEqual([
      expect.objectContaining({ field: 'host', paramValue: null }),
      expect.objectContaining({ field: 'labels', paramValue: { template: 'mysql' } })
    ]);
  });

  it('ignores catalog defaults on edit and rejects an external catalog return target on create', async () => {
    const search = new URLSearchParams({
      from: 'catalog',
      serviceName: 'Payments',
      returnTo: '/entities/7',
      app: 'website'
    });
    const edit = renderController('edit', `/monitors/7/edit?${search}`, true);
    await waitFor(() => expect(edit.current().state.draft?.monitor.labels).toBeNull());
    expect(screen.queryByText('catalogMonitor.probeAddress')).not.toBeInTheDocument();
    cleanup();
    search.set('returnTo', '//example.invalid/entities/7');
    const create = renderController('new', `/monitors/new?${search}`, true);
    await waitFor(() => expect(create.current().state.draft).toBeDefined());
    expect(create.current().state.draft?.monitor.labels).toBeUndefined();
    expect(screen.queryByText('catalogMonitor.probeAddress')).not.toBeInTheDocument();
    act(() => create.current().actions.cancel());
    expect(create.router.state.location.pathname).toBe('/monitors');
  });

  it('keeps a stale deployment create link outside the form and returns to the original bindings', async () => {
    const record =
      '/entities/7?deployment=observed&serviceName=Payments&start=1000&end=2000&timeZone=UTC#entity-monitors';
    catalogReads.loadServiceObservation.mockResolvedValue({ entity: { id: 11 } });
    const routed = renderController(
      'new',
      `/monitors/new?${new URLSearchParams({ from: 'catalog', returnTo: record, app: 'website' })}`,
      true
    );
    expect(await screen.findByText('catalogMonitor.unverified')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'common.save' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'common.back' }));
    const { pathname, search, hash } = routed.router.state.location;
    expect(pathname + search + hash).toBe(record);
    expect(api.saveMonitor).not.toHaveBeenCalled();
  });

  it('rechecks the association before a contextual save and stops if the deployment was reassigned', async () => {
    const record = '/entities/7?deployment=observed&serviceName=Payments&start=1000&end=2000&timeZone=UTC';
    const routed = renderController(
      'new',
      `/monitors/new?${new URLSearchParams({ from: 'catalog', returnTo: record, app: 'website' })}`,
      true
    );
    fireEvent.change(await screen.findByLabelText('monitor.name'), { target: { value: 'operator check' } });
    const invalidate = vi.spyOn(routed.client, 'invalidateQueries');
    catalogReads.loadServiceObservation.mockResolvedValue({ entity: { id: 11 } });
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    expect(await screen.findByText('catalogMonitor.unverified')).toBeVisible();
    expect(routed.router.state.location.pathname).toBe('/monitors/new');
    expect(api.saveMonitor).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it.each(['bad', '0', '9007199254740992'])('rejects invalid edit id %s without a detail request', async id => {
    const routed = renderController('edit', `/monitors/${id}/edit`);
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('missing'));
    expect(api.loadMonitorDetail).not.toHaveBeenCalled();
    expect(api.loadMonitorApps).not.toHaveBeenCalled();
    expect(api.loadMonitorCollectors).not.toHaveBeenCalled();
    expect(api.loadMonitorParamDefines).not.toHaveBeenCalled();
  });

  it('forwards query AbortSignals and creates a draft from URL application state', async () => {
    const routed = renderController('new', '/monitors/new?app=website&scrape=static');
    await waitFor(() => expect(routed.current().state.draft?.monitor.app).toBe('website'));
    expect(api.loadMonitorApps).toHaveBeenCalledWith('en-US', expect.any(AbortSignal));
    expect(api.loadMonitorCollectors).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(api.loadMonitorParamDefines).toHaveBeenCalledWith('website', expect.any(AbortSignal));
  });

  it('reloads editor application labels when the active locale changes', async () => {
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(api.loadMonitorApps).toHaveBeenLastCalledWith('en-US', expect.any(AbortSignal)));

    runtime.locale = 'pt';
    await act(async () => routed.router.navigate('/monitors/new?app=website&scrape=static'));

    await waitFor(() => expect(api.loadMonitorApps).toHaveBeenLastCalledWith('pt-BR', expect.any(AbortSignal)));
    expect(api.loadMonitorApps).toHaveBeenCalledTimes(2);
  });

  it('locks detect and save commands, aborting without notifying when the source changes', async () => {
    const pending = deferred<void>();
    api.detectMonitor.mockReturnValue(pending.promise);
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));
    let first!: Promise<void>;
    act(() => {
      first = routed.current().actions.detect();
      void routed.current().actions.detect();
      void routed.current().actions.save();
    });
    expect(api.detectMonitor).toHaveBeenCalledTimes(1);
    expect(api.saveMonitor).not.toHaveBeenCalled();
    expect(routed.current().state.command).toBe('detecting');
    const signal = api.detectMonitor.mock.calls[0]?.[1] as AbortSignal;
    expect(signal.aborted).toBe(false);
    await act(async () => routed.router.navigate('/monitors/new?app=website&scrape=http_sd'));
    expect(signal.aborted).toBe(true);
    pending.resolve();
    await act(async () => first);
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('freezes the draft and source controls while a command owns the payload snapshot', async () => {
    const pending = deferred<void>();
    api.detectMonitor.mockReturnValue(pending.promise);
    const routed = renderController('new', '/monitors/new?app=website&scrape=static');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));
    act(() => {
      const actions = routed.current().actions;
      void actions.detect();
      actions.updateMonitor({ name: 'changed-after-detect' });
      actions.changeSource({ scrape: 'http_sd' });
    });

    await waitFor(() => expect(routed.current().state.command).toBe('detecting'));
    expect(routed.current().state.draft?.monitor.name).toBe('home');
    expect(routed.router.state.location.search).toBe('?app=website&scrape=static');
    pending.resolve();
    await waitFor(() => expect(routed.current().state.command).toBe('idle'));
  });

  it('keeps an honest detection result until the draft changes', async () => {
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));

    await act(async () => routed.current().actions.detect());

    expect(routed.current().state.feedback).toBe('detect-success');
    act(() => routed.current().actions.updateMonitor({ name: 'home-updated' }));
    expect(routed.current().state.feedback).toBeNull();

    api.detectMonitor.mockRejectedValueOnce(new ApiMessageError('connection rejected', { status: 400 }));
    await act(async () => routed.current().actions.detect());
    expect(routed.current().state.feedback).toEqual({
      kind: 'failure',
      action: 'detect',
      failure: 'validation'
    });
  });

  it('retires idle command feedback when route navigation changes the source', async () => {
    const routed = renderController('new', '/monitors/new?app=website&scrape=static');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));
    await act(async () => routed.current().actions.detect());
    expect(routed.current().state.feedback).toBe('detect-success');

    await act(async () => routed.router.navigate('/monitors/new?app=website&scrape=http_sd'));
    await waitFor(() => expect(routed.current().state.feedback).toBeNull());
    await act(async () => routed.router.navigate('/monitors/new?app=website&scrape=static'));

    expect(routed.current().state.feedback).toBeNull();
  });

  it('allows cancel to abort a pending save and leave without late completion effects', async () => {
    const pending = deferred<void>();
    api.saveMonitor.mockReturnValue(pending.promise);
    const routed = renderController('new', '/monitors/new?app=website&returnTo=%2Fmonitors');
    const invalidate = vi.spyOn(routed.client, 'invalidateQueries');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));
    let save!: Promise<void>;
    act(() => {
      save = routed.current().actions.save();
    });
    await waitFor(() => expect(api.saveMonitor).toHaveBeenCalledTimes(1));
    const signal = api.saveMonitor.mock.calls[0]?.[2] as AbortSignal;

    act(() => routed.current().actions.cancel());

    expect(signal.aborted).toBe(true);
    expect(routed.router.state.location.pathname).toBe('/monitors');
    pending.resolve();
    await expect(save).resolves.toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: monitorQueryKeys.lists(), refetchType: 'none' });
    expect(notify.success).not.toHaveBeenCalled();
    expect(notify.error).not.toHaveBeenCalled();
  });

  it('keeps the active source when an older define request resolves last', async () => {
    const httpDefines = deferred<unknown[]>();
    const dnsDefines = deferred<unknown[]>();
    api.loadMonitorParamDefines.mockImplementation((source: string) => {
      if (source === 'http_sd') return httpDefines.promise;
      if (source === 'dns_sd') return dnsDefines.promise;
      return Promise.resolve([]);
    });
    const routed = renderController('new', '/monitors/new?app=website&scrape=http_sd');
    await waitFor(() => expect(api.loadMonitorParamDefines).toHaveBeenCalledWith('http_sd', expect.any(AbortSignal)));

    await act(async () => routed.router.navigate('/monitors/new?app=website&scrape=dns_sd'));
    dnsDefines.resolve([{ ...headersDefine, app: 'dns_sd', field: 'dnsServer' }]);
    await waitFor(() => expect(routed.current().state.draft?.params[0]?.field).toBe('dnsServer'));

    httpDefines.resolve([{ ...headersDefine, app: 'http_sd', field: 'url' }]);
    await act(async () => Promise.resolve());
    expect(routed.current().state.sourceKey).toContain('dns_sd');
    expect(routed.current().state.draft?.params.map(param => param.field)).toEqual(['dnsServer']);
  });

  it('retries only the active failed source and classifies it independently', async () => {
    api.loadMonitorApps
      .mockRejectedValueOnce(new ApiMessageError('offline', { status: 503 }))
      .mockResolvedValueOnce([{ value: 'website', label: 'Website' }]);
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('unavailable'));
    await act(async () => routed.current().actions.retry());
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    expect(api.loadMonitorApps).toHaveBeenCalledTimes(2);
    expect(api.loadMonitorCollectors).toHaveBeenCalledTimes(1);

    cleanup();
    api.loadMonitorApps.mockRejectedValue(new MonitorContractError('bad apps'));
    const contract = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(contract.current().state.evidence.kind).toBe('error'));
  });

  it('canonicalizes invalid URL values without choosing an application for the user', async () => {
    const routed = renderController('new', '/monitors/new?app=unknown&scrape=wrong&returnTo=%2Fmonitors');
    await waitFor(() => expect(routed.router.state.location.search).toBe('?scrape=static&returnTo=%2Fmonitors'));
    expect(routed.current().state.draft).toBeUndefined();
  });

  it('keeps a hide=true application as a valid creation source', async () => {
    api.loadMonitorApps.mockResolvedValue([{ category: 'database', value: 'mysql', label: 'MySQL', hide: true }]);
    const routed = renderController('new', '/monitors/new?app=mysql');

    await waitFor(() => expect(routed.current().state.draft?.monitor.app).toBe('mysql'));
    expect(routed.router.state.location.search).toBe('?app=mysql');
    expect(api.loadMonitorParamDefines).toHaveBeenCalledWith('mysql', expect.any(AbortSignal));
  });

  it('keeps the application chooser ready when scrape is present without an application', async () => {
    const routed = renderController('new', '/monitors/new?scrape=http_sd');

    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('ready'));
    expect(routed.current().state.draft).toBeUndefined();
    expect(api.loadMonitorParamDefines).not.toHaveBeenCalled();
  });

  it('preserves safe return context through generic create application selection and cancel', async () => {
    const routed = renderController('new', '/monitors/new?returnTo=%2Fmonitors%3Fstatus%3D2%26pageIndex%3D3');
    await waitFor(() => expect(routed.current().state.draft).toBeUndefined());

    act(() => routed.current().actions.changeSource({ app: 'website', scrape: 'static' }));
    await waitFor(() => expect(routed.current().state.draft?.monitor.app).toBe('website'));
    expect(routed.router.state.location.search).toContain('app=website');
    expect(routed.router.state.location.search).toContain('returnTo=%2Fmonitors%3Fstatus%3D2%26pageIndex%3D3');

    act(() => routed.current().actions.cancel());
    expect(routed.router.state.location.pathname).toBe('/monitors');
    expect(routed.router.state.location.search).toBe('?status=2&pageIndex=3');
    expect(api.detectMonitor).not.toHaveBeenCalled();
    expect(api.saveMonitor).not.toHaveBeenCalled();
  });

  it('falls back safely when generic create receives an external return target', async () => {
    const routed = renderController('new', '/monitors/new?returnTo=https%3A%2F%2Fevil.example%2Fcollect');
    await waitFor(() => expect(routed.current().state.draft).toBeUndefined());

    act(() => routed.current().actions.cancel());

    expect(routed.router.state.location.pathname).toBe('/monitors');
    expect(routed.router.state.location.search).toBe('');
    expect(api.detectMonitor).not.toHaveBeenCalled();
    expect(api.saveMonitor).not.toHaveBeenCalled();
  });

  it('rejects direct edit scrape drift but transitions an explicit in-page change', async () => {
    api.loadMonitorParamDefines.mockImplementation((app: string) =>
      Promise.resolve(
        app === 'http_sd'
          ? [
              {
                id: null,
                app,
                field: 'url',
                name: { 'en-US': 'URL' },
                type: 'text',
                required: true,
                defaultValue: null,
                placeholder: null,
                range: null,
                limit: null,
                options: null,
                keyAlias: null,
                valueAlias: null,
                depend: null,
                hide: false
              }
            ]
          : []
      )
    );
    const direct = renderController('edit', '/monitors/7/edit?scrape=http_sd');
    await waitFor(() => expect(direct.router.state.location.search).toBe('?scrape=static'));
    cleanup();

    const explicit = renderController('edit', '/monitors/7/edit');
    await waitFor(() => expect(explicit.current().state.draft).toBeDefined());
    act(() => explicit.current().actions.changeSource({ scrape: 'http_sd' }));
    await waitFor(() => expect(explicit.current().state.draft?.monitor.scrape).toBe('http_sd'));
    expect(explicit.current().state.sourceKey).toContain('http_sd');
  });

  it('navigates after an acknowledged edit without blocking on a second detail read', async () => {
    const hostDefine = { ...headersDefine, field: 'host', type: 'host', name: { 'en-US': 'Host' } };
    const portDefine = { ...headersDefine, field: 'port', type: 'number', name: { 'en-US': 'Port' } };
    const exactDetail = {
      ...detail,
      monitor: { ...detail.monitor, instance: '127.0.0.1:4210', labels: {}, annotations: {} },
      params: [
        { id: 4, monitorId: 7, field: 'host', type: 1, paramValue: '127.0.0.1' },
        { id: 5, monitorId: 7, field: 'port', type: 0, paramValue: '4210' }
      ]
    };
    api.loadMonitorParamDefines.mockResolvedValue([hostDefine, portDefine]);
    api.loadMonitorDetail.mockResolvedValue(exactDetail);
    const routed = renderController('edit', '/monitors/7/edit?returnTo=%2Fmonitors%3Fapp%3Dwebsite');
    await waitFor(() => expect(routed.current().state.draft?.monitor.id).toBe(7));
    await act(async () => routed.current().actions.save());
    expect(api.saveMonitor).toHaveBeenCalledWith(
      'edit',
      expect.objectContaining({ monitor: expect.objectContaining({ instance: '127.0.0.1' }) }),
      expect.any(AbortSignal)
    );
    expect(api.loadMonitorDetail).toHaveBeenCalledTimes(1);
    expect(routed.router.state.location.pathname).toBe('/monitors');
    expect(notify.success).toHaveBeenCalledWith('monitor.editor.saveSuccess');
  });

  it.each([
    [new ApiMessageError('private permission', { status: 403 }), 'permission'],
    [new ApiMessageError('private validation', { status: 422 }), 'validation'],
    [new ApiMessageError('private conflict', { status: 409 }), 'conflict'],
    [new ApiMessageError('private unavailable', { status: 503 }), 'unavailable'],
    [new MonitorContractError('private contract'), 'contract'],
    [new Error('private failure'), 'error']
  ] as const)('keeps a redacted actionable detect failure class for %s', async (reason, failure) => {
    api.detectMonitor.mockRejectedValueOnce(reason);
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));

    await act(async () => routed.current().actions.detect());

    expect(routed.current().state.feedback).toEqual({ kind: 'failure', action: 'detect', failure });
    expect(routed.current().state.feedback).not.toHaveProperty('message');
  });

  it.each([
    'Public Key Retrieval is not allowed',
    'Connection refused',
    'HTTP 401 Unauthorized',
    'SNMP request timed out'
  ])('preserves the backend detect diagnostic for every monitor type: %s', async diagnostic => {
    api.detectMonitor.mockRejectedValueOnce(new ApiMessageError(diagnostic, { code: 15, status: 200 }));
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));

    await act(async () => routed.current().actions.detect());

    expect(routed.current().state.feedback).toEqual({
      kind: 'failure',
      action: 'detect',
      failure: 'validation',
      diagnostic
    });
    expect(notify.error).toHaveBeenCalledWith(`monitor.editor.detectFailed: ${diagnostic}`);
  });

  it('returns a direct edit save and cancel to the monitor application context', async () => {
    const saved = renderController('edit', '/monitors/7/edit');
    await waitFor(() => expect(saved.current().state.draft?.monitor.app).toBe('website'));

    await act(async () => saved.current().actions.save());

    expect(saved.router.state.location.pathname).toBe('/monitors');
    expect(saved.router.state.location.search).toBe('?app=website');
    cleanup();

    const cancelled = renderController('edit', '/monitors/7/edit');
    await waitFor(() => expect(cancelled.current().state.draft?.monitor.app).toBe('website'));
    act(() => cancelled.current().actions.cancel());
    expect(cancelled.router.state.location.pathname).toBe('/monitors');
    expect(cancelled.router.state.location.search).toBe('?app=website');
  });

  it('navigates after an acknowledged create without issuing identity read-back requests', async () => {
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));

    await act(async () => routed.current().actions.save());

    expect(api.saveMonitor).toHaveBeenCalledTimes(1);
    expect(notify.success).toHaveBeenCalledWith('monitor.editor.saveSuccess');
    expect(api.loadMonitorDetail).not.toHaveBeenCalled();
    expect(routed.router.state.location.pathname).toBe('/monitors');
  });

  it('reports an uncertain create response without issuing an identity scan', async () => {
    api.saveMonitor.mockRejectedValue(new ApiMessageError('ambiguous create response', { code: 1, status: 200 }));
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));

    await act(async () => routed.current().actions.save());

    expect(api.saveMonitor).toHaveBeenCalledTimes(1);
    expect(notify.success).not.toHaveBeenCalledWith('monitor.editor.saveSuccess');
    expect(notify.warning).toHaveBeenCalledWith('monitor.editor.saveUnknown');
    expect(notify.error).not.toHaveBeenCalled();
    expect(routed.router.state.location.pathname).toBe('/monitors/new');
    expect(routed.current().state.feedback).toBe('save-unknown');
  });

  it('marks the edited detail stale as soon as the write is acknowledged', async () => {
    const routed = renderController('edit', '/monitors/7/edit?returnTo=%2Fmonitors');
    const invalidate = vi.spyOn(routed.client, 'invalidateQueries');
    await waitFor(() => expect(routed.current().state.draft?.monitor.id).toBe(7));

    await act(async () => routed.current().actions.save());

    expect(invalidate).toHaveBeenCalledWith({
      queryKey: monitorQueryKeys.detail(7),
      exact: true,
      refetchType: 'none'
    });
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(api.loadMonitorDetail).toHaveBeenCalledTimes(1);
    expect(notify.warning).not.toHaveBeenCalled();
  });

  it('classifies an unsafe canonical parameter definition as non-retryable', async () => {
    api.loadMonitorParamDefines.mockResolvedValue([{ ...headersDefine, type: 'unsupported' }]);
    const routed = renderController('new', '/monitors/new?app=website');

    await waitFor(() => expect(routed.current().state.evidence.kind).toBe('invalid'));
    expect(routed.current().state.draft).toBeUndefined();
  });

  it('reports save failure only when the write itself is definitely rejected', async () => {
    api.saveMonitor.mockRejectedValue(new ApiMessageError('write rejected', { status: 400 }));
    const routed = renderController('new', '/monitors/new?app=website');
    const invalidate = vi.spyOn(routed.client, 'invalidateQueries');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => routed.current().actions.updateMonitor({ name: 'home' }));

    await act(async () => routed.current().actions.save());

    expect(invalidate).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledWith('monitor.editor.saveFailed');
    expect(notify.success).not.toHaveBeenCalledWith('monitor.editor.saveSuccess');
    expect(routed.router.state.location.pathname).toBe('/monitors/new');
    expect(routed.current().state.feedback).toEqual({
      kind: 'failure',
      action: 'save',
      failure: 'validation'
    });
  });

  it('blocks save while a structured row reports invalid state', async () => {
    api.loadMonitorParamDefines.mockResolvedValue([headersDefine]);
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());
    act(() => {
      routed.current().actions.updateMonitor({ name: 'home' });
      routed.current().actions.setParamValid('headers', false);
    });
    await act(async () => routed.current().actions.save());
    expect(api.saveMonitor).not.toHaveBeenCalled();
    expect(notify.warning).toHaveBeenCalledWith('monitor.editor.validation');
    expect(routed.current().state.validationIssues).toContain('param:headers');
    act(() => routed.current().actions.setParamValid('headers', true));
    expect(routed.current().state.validationIssues).not.toContain('param:headers');
  });

  it('exposes and clears name, interval, and cron validation issues', async () => {
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.draft).toBeDefined());

    await act(async () => routed.current().actions.save());
    expect(routed.current().state.validationIssues).toContain('name');
    act(() => routed.current().actions.updateMonitor({ name: 'home', intervals: 1 }));
    expect(routed.current().state.validationIssues).not.toContain('name');
    expect(routed.current().state.validationIssues).toContain('intervals');
    act(() => routed.current().actions.updateMonitor({ intervals: 10, scheduleType: 'cron', cronExpression: '* * *' }));
    expect(routed.current().state.validationIssues).not.toContain('intervals');
    expect(routed.current().state.validationIssues).toContain('cronExpression');
    act(() => routed.current().actions.updateMonitor({ cronExpression: '0 * * * * *' }));
    expect(routed.current().state.validationIssues).toEqual([]);
  });

  it('preserves same-tick parameter values and validity in both update orders', async () => {
    api.loadMonitorParamDefines.mockResolvedValue([headersDefine]);
    const routed = renderController('new', '/monitors/new?app=website');
    await waitFor(() => expect(routed.current().state.draft?.params).toHaveLength(1));

    act(() => {
      routed.current().actions.setParamValid('headers', false);
      routed.current().actions.updateParam('headers', { authorization: 'first' });
    });
    expect(routed.current().state.draft?.params[0]?.paramValue).toEqual({ authorization: 'first' });
    expect(routed.current().state.draft?.invalidParamFields).toContain('headers');

    act(() => {
      routed.current().actions.updateParam('headers', { authorization: 'second' });
      routed.current().actions.setParamValid('headers', true);
    });
    expect(routed.current().state.draft?.params[0]?.paramValue).toEqual({ authorization: 'second' });
    expect(routed.current().state.draft?.invalidParamFields).not.toContain('headers');
  });

  it.each([
    ['new', 'api', 80, 443],
    ['edit', 'ftp', 21, 22]
  ] as const)('shares the %s %s secure-port transition through editor actions', async (mode, app, port, next) => {
    api.loadMonitorApps.mockResolvedValue([{ value: app, label: app.toUpperCase() }]);
    api.loadMonitorParamDefines.mockResolvedValue([
      { ...headersDefine, app, field: 'port', type: 'number', defaultValue: String(port) },
      { ...headersDefine, app, field: 'ssl', type: 'boolean', defaultValue: 'false' }
    ]);
    if (mode === 'edit') {
      api.loadMonitorDetail.mockResolvedValue({
        ...detail,
        monitor: { ...detail.monitor, app },
        params: [
          { id: 4, monitorId: 7, field: 'port', type: 0, paramValue: String(port) },
          { id: 5, monitorId: 7, field: 'ssl', type: 1, paramValue: 'false' }
        ]
      });
    }
    const route = mode === 'new' ? `/monitors/new?app=${app}` : '/monitors/7/edit';
    const routed = renderController(mode, route);
    await waitFor(() => expect(routed.current().state.draft?.params).toHaveLength(2));

    act(() => routed.current().actions.updateParam('ssl', true));

    expect(routed.current().state.draft?.params.find(param => param.field === 'port')?.paramValue).toBe(next);
  });

  it('does not report a default-port adjustment after a same-event custom port change', async () => {
    api.loadMonitorApps.mockResolvedValue([{ value: 'api', label: 'API' }]);
    api.loadMonitorParamDefines.mockResolvedValue([
      { ...headersDefine, app: 'api', field: 'port', type: 'number', defaultValue: '80' },
      { ...headersDefine, app: 'api', field: 'ssl', type: 'boolean', defaultValue: 'false' }
    ]);
    const routed = renderController('new', '/monitors/new?app=api');
    await waitFor(() => expect(routed.current().state.draft?.params).toHaveLength(2));

    act(() => {
      routed.current().actions.updateParam('port', 8080);
      routed.current().actions.updateParam('ssl', true);
    });

    expect(routed.current().state.draft?.params.find(param => param.field === 'port')?.paramValue).toBe(8080);
    expect(notify.info).not.toHaveBeenCalled();
  });
});

function ReturnedRecord() {
  const { state, actions } = useEntityDetailController();
  return <EntityDetailView state={state} actions={actions} />;
}

function renderController(mode: 'new' | 'edit', entry: string, showForm = false, record: ReactNode = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  let controller: ReturnType<typeof useMonitorEditorController> | undefined;
  function Probe() {
    const value = useMonitorEditorController(mode);
    useLayoutEffect(() => {
      controller = value;
    }, [value]);
    return showForm ? <MonitorEditorFormView mode={mode} controller={value} /> : null;
  }
  const router = createMemoryRouter(
    [
      {
        path: '/monitors/new',
        element: (
          <QueryClientProvider client={client}>
            <Probe />
          </QueryClientProvider>
        )
      },
      {
        path: '/monitors/:monitorId/edit',
        element: (
          <QueryClientProvider client={client}>
            <Probe />
          </QueryClientProvider>
        )
      },
      { path: applicationRoutePaths.instrumentation, element: null },
      { path: '/monitors', element: null },
      { path: '/entities/:entityId', element: <QueryClientProvider client={client}>{record}</QueryClientProvider> }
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
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}
