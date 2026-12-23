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
import { App } from 'antd';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  applyRegistration: vi.fn(),
  previewRegistration: vi.fn()
}));
vi.mock('../api/entity-registration-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/entity-registration-api')>()),
  ...api
}));

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { RegistrationEntry, RegistrationResult, RegistrationScope } from '../model/entity-registration-model';
import { entityQueryKeys } from '../controller/entity-query-keys';
import { useEntityRegistration } from '../controller/use-entity-registration';
import { EntityRegistration } from './entity-registration';
import styles from './entity-registration.module.css';
import stylesSource from './entity-registration.module.css?raw';

const scope: RegistrationScope = {
  start: 1_700_000_000_000,
  end: 1_700_000_360_000,
  environment: 'prod',
  serviceNamespace: 'payments',
  search: 'checkout'
};
const rows = Array.from({ length: 12 }, (_, index) => entry(`service-${String(index + 1).padStart(2, '0')}`, index));

describe('EntityRegistration', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });

  beforeEach(() => {
    vi.clearAllMocks();
    api.previewRegistration.mockResolvedValue(rows);
    api.applyRegistration.mockResolvedValue([]);
  });

  afterEach(cleanup);

  it('counts logical services by namespace and name while submitting every selected deployment', async () => {
    const deployments = [
      entry('checkout', 1),
      entry('checkout', 2, {
        service: { serviceName: 'checkout', serviceNamespace: 'payments', environment: 'stage' }
      }),
      entry('checkout', 3, { service: { serviceName: 'checkout', serviceNamespace: 'store', environment: 'stage' } })
    ];
    api.previewRegistration.mockResolvedValue(deployments);
    renderRegistration({ scope: { start: scope.start, end: scope.end } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));
    await screen.findByRole('button', { name: i18n.t('entityRegistration.confirm', { count: 3 }) });
    expect(
      screen.getByText(i18n.t('entityRegistration.summary', { services: 2, monitors: 3, conflicts: 0 }))
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.confirm', { count: 3 }) }));
    await waitFor(() => expect(api.applyRegistration.mock.calls[0]?.[1]).toEqual(deployments));
  });

  it('freezes the reviewed cross-page selection and retries only unfinished rows across preview changes', async () => {
    let resolveApply: ((results: RegistrationResult[]) => void) | undefined;
    api.applyRegistration.mockImplementationOnce(() => new Promise(resolve => (resolveApply = resolve)));
    const applied = vi.fn();
    const rendered = renderRegistration({ onApplied: applied });

    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));
    await screen.findByText('service-01');
    fireEvent.click(rowCheckbox('service-01'));
    expect(rowCheckbox('service-01')).not.toBeChecked();

    fireEvent.click(screen.getByTitle('2'));
    const pageTwoRow = await screen.findByRole('row', { name: /service-12/ });
    expect(within(pageTwoRow).getByRole('checkbox')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.confirm', { count: 11 }) }));

    await waitFor(() => expect(api.applyRegistration).toHaveBeenCalledTimes(1));
    const first = api.applyRegistration.mock.calls[0]?.[1] as RegistrationEntry[];
    expect(first).toHaveLength(11);
    expect(first.map(row => row.service.serviceName)).not.toContain('service-01');
    expect(first.map(row => row.service.serviceName)).toContain('service-12');

    rendered.client.setQueryData(
      entityQueryKeys.registration('workspace-a', scope),
      rows.map(row => (row.service.serviceName === 'service-03' ? { ...row, status: 'ignored' as const } : row))
    );
    await act(async () => {
      resolveApply?.([
        { service: rows[1]!.service, status: 'created', entityId: 102 },
        { service: rows[2]!.service, status: 'missing', entityId: null },
        { service: rows[11]!.service, status: 'unavailable', entityId: null }
      ]);
      await Promise.resolve();
    });

    expect(
      await screen.findByText(i18n.t('entityRegistration.partial', { completed: 1, remaining: 10 }))
    ).toBeInTheDocument();
    expectRegistrationTag('service-12', 'entityRegistration.states.unavailable', 'error');
    fireEvent.click(screen.getByTitle('1'));
    const created = await screen.findByRole('link', { name: 'service-02' });
    expectRegistrationTag('service-02', 'entityRegistration.states.created', 'success');
    expectRegistrationTag('service-03', 'entityRegistration.states.missing', 'error');
    const createdPath = new URL(created.getAttribute('href')!, 'https://hertzbeat.local');
    expect(createdPath.pathname).toBe('/entities/102');
    expect(Object.fromEntries(createdPath.searchParams)).toMatchObject({
      deployment: 'observed',
      serviceName: 'service-02',
      serviceNamespace: 'payments',
      environment: 'prod',
      start: String(scope.start),
      end: String(scope.end),
      timeZone: 'Asia/Shanghai'
    });
    expect(applied).toHaveBeenCalled();

    const retry = await screen.findByRole('button', {
      name: new RegExp(`${i18n.t('entityRegistration.retry', { count: 10 })}$`)
    });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    await waitFor(() => expect(api.applyRegistration).toHaveBeenCalledTimes(2));
    const retryPayload = api.applyRegistration.mock.calls[1]?.[1] as RegistrationEntry[];
    expect(retryPayload).toHaveLength(10);
    expect(retryPayload.map(row => row.service.serviceName).sort()).toEqual(
      rows.slice(2).map(row => row.service.serviceName)
    );
    expect(retryPayload.map(row => row.service.serviceName)).not.toContain('service-02');
    expect(retryPayload.map(row => row.service.serviceName)).toContain('service-03');
    expect(retryPayload.map(row => row.service.serviceName)).toContain('service-12');
  });

  it.each(['created', 'registered'] as const)('links the %s outcome to its deployment and window', async status => {
    const shipping = entry('shipping', 10, {
      service: { serviceName: 'shipping', serviceNamespace: 'shipping', environment: 'prod' }
    });
    api.previewRegistration.mockResolvedValue([...rows.slice(0, 10), shipping, rows[11]]);
    api.applyRegistration.mockResolvedValue([{ service: shipping.service, status, entityId: 1202 }]);
    renderRegistration({ timeZone: 'Asia/Shanghai' });

    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));
    await screen.findByText('service-01');
    fireEvent.click(screen.getByTitle('2'));
    await screen.findByRole('row', { name: /shipping/ });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.confirm', { count: 12 }) }));

    const link = await screen.findByRole('link', { name: 'shipping' });
    expectRegistrationTag('shipping', `entityRegistration.states.${status}`, 'success');
    const path = new URL(link.getAttribute('href')!, 'https://hertzbeat.local');
    expect(path.pathname).toBe('/entities/1202');
    expect(Object.fromEntries(path.searchParams)).toEqual({
      deployment: 'observed',
      serviceName: 'shipping',
      serviceNamespace: 'shipping',
      environment: 'prod',
      start: String(scope.start),
      end: String(scope.end),
      timeZone: 'Asia/Shanghai'
    });
  });

  it('shows conflict and ignored evidence per row without making either row automatically writable', async () => {
    const conflict = entry('conflict-service', 20, {
      status: 'conflict',
      entityId: null,
      monitorConflicts: 2
    });
    const ignored = entry('ignored-service', 21, {
      status: 'ignored',
      entityId: null,
      monitors: [],
      monitorConflicts: 0
    });
    const registered = entry('registered-service', 22, {
      status: 'registered',
      entityId: 122,
      monitors: [],
      monitorConflicts: 3
    });
    const ambiguous = entry('ambiguous-service', 23, { status: 'conflict', monitors: [] });
    api.previewRegistration.mockResolvedValue([rows[0], conflict, ignored, registered, ambiguous]);
    api.applyRegistration.mockResolvedValue([{ service: rows[0]!.service, status: 'conflict', entityId: null }]);
    renderRegistration();

    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));
    await screen.findByText('conflict-service');
    expectRegistrationTag('registered-service', 'entityRegistration.states.registered', 'success');
    expectRegistrationTag('service-01', 'entity.catalog.pendingRegistration', 'warning');
    expectRegistrationTag('conflict-service', 'entityRegistration.states.conflict', 'error');
    expectRegistrationTag('ignored-service', 'entityRegistration.states.ignored', 'default');
    const ambiguousRow = within(screen.getByRole('row', { name: /ambiguous-service/ }));
    const conflictTags = ambiguousRow.getAllByText(i18n.t('entityRegistration.states.conflict'));
    expect(conflictTags).toHaveLength(1);
    expect(conflictTags[0]).toHaveClass('ant-tag-error');
    expect(ambiguousRow.queryByText(i18n.t('entityRegistration.monitorConflicts', { count: 0 }))).toBeNull();
    const conflictRow = within(screen.getByRole('row', { name: /conflict-service/ }));
    expect(conflictRow.getByText(i18n.t('entityRegistration.monitorConflicts', { count: 2 }))).toBeInTheDocument();
    const registeredRow = within(screen.getByRole('row', { name: /registered-service/ }));
    expect(registeredRow.getByText(i18n.t('entityRegistration.monitorConflicts', { count: 3 }))).toBeInTheDocument();
    expect(registeredRow.queryByText(i18n.t('entityRegistration.states.conflict'))).toBeNull();
    expect(rowCheckbox('conflict-service')).toBeDisabled();
    expect(rowCheckbox('ignored-service')).toBeDisabled();
    expect(screen.getAllByText(i18n.t('entityRegistration.ignoredHint')).length).toBeGreaterThan(0);
    expect(screen.getByText(i18n.t('entityRegistration.conflictHint')).closest('.ant-alert')).toHaveClass(
      'ant-alert-warning'
    );

    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.confirm', { count: 1 }) }));
    await waitFor(() => expect(api.applyRegistration).toHaveBeenCalledWith(scope, [rows[0]]));
    await waitFor(() => expectRegistrationTag('service-01', 'entityRegistration.states.conflict', 'error'));
  });

  it('retires an open review immediately when the workspace changes or permission is lost', async () => {
    const rendered = renderRegistration({ workspaceId: 'workspace-a' });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));
    await screen.findByRole('dialog');

    rendered.rerender(view({ workspaceId: 'workspace-b' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.applyRegistration).not.toHaveBeenCalled();

    rendered.rerender(view({ workspaceId: 'workspace-b', canWrite: false }));
    expect(screen.queryByRole('button', { name: i18n.t('entityRegistration.action') })).not.toBeInTheDocument();
  });

  it('discards review outcomes and selection state when the dialog is reopened for a new scope', async () => {
    api.applyRegistration.mockResolvedValue(
      rows.slice(1).map((row, index) => ({
        service: row.service,
        status: 'created' as const,
        entityId: 102 + index
      }))
    );
    const rendered = renderRegistration();

    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));
    await screen.findByText('service-01');
    fireEvent.click(rowCheckbox('service-01'));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.confirm', { count: 11 }) }));
    await screen.findByText(i18n.t('entityRegistration.completed', { completed: 11, remaining: 0 }));
    const close = screen.getAllByRole('button', { name: i18n.t('common.close') }).at(-1)!;
    expect(close).toHaveFocus();
    fireEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const nextScope = { ...scope, start: scope.start + 3_600_000, end: scope.end + 3_600_000 };
    rendered.rerender(view({ scope: nextScope }, rendered.client));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));

    await screen.findByText('service-01');
    expect(
      await screen.findByRole('button', { name: i18n.t('entityRegistration.confirm', { count: 12 }) })
    ).toBeEnabled();
  });

  it('ignores in-flight apply results and callbacks after the workspace changes', async () => {
    let resolveApply: ((results: RegistrationResult[]) => void) | undefined;
    api.applyRegistration.mockImplementationOnce(() => new Promise(resolve => (resolveApply = resolve)));
    const previousApplied = vi.fn();
    const currentApplied = vi.fn();
    const rendered = renderRegistration({ workspaceId: 'workspace-a', onApplied: previousApplied });

    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));
    await screen.findByText('service-01');
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.confirm', { count: 12 }) }));
    await waitFor(() => expect(api.applyRegistration).toHaveBeenCalledTimes(1));

    rendered.rerender(view({ workspaceId: 'workspace-b', onApplied: currentApplied }, rendered.client));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await act(async () => {
      resolveApply?.([{ service: rows[0]!.service, status: 'created', entityId: 101 }]);
      await Promise.resolve();
    });

    expect(previousApplied).not.toHaveBeenCalled();
    expect(currentApplied).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));
    expect(
      await screen.findByRole('button', { name: i18n.t('entityRegistration.confirm', { count: 12 }) })
    ).toBeEnabled();
  });

  it('keeps the dialog and actions bounded, wrapping, and exposing a horizontally scrollable table', async () => {
    renderRegistration();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('entityRegistration.action') }));
    await screen.findByRole('dialog');
    expect(document.querySelector(`.${styles.dialog}`)).toBeInTheDocument();
    expect(document.querySelector(`.${styles.footer}`)).toBeInTheDocument();
    expect(stylesSource).toMatch(/\.dialog\s*\{[^}]*max-width:\s*calc\(100vw - 32px\)/s);
    expect(stylesSource).toMatch(/\.footer\s*\{[^}]*flex-wrap:\s*wrap/s);
    expect(document.querySelector('.ant-table-content')).toHaveStyle({ overflowX: 'auto' });
  });
});

type RegistrationOverrides = {
  scope?: RegistrationScope;
  workspaceId?: string;
  timeZone?: string;
  canWrite?: boolean;
  onApplied?: () => void;
};

function renderRegistration(overrides: RegistrationOverrides = {}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false }
    }
  });
  const rendered = render(view(overrides, client));
  return { ...rendered, client };
}

function view(overrides: RegistrationOverrides = {}, client = new QueryClient()) {
  const workspaceId = overrides.workspaceId ?? 'workspace-a';
  const registrationScope = overrides.scope ?? scope;
  return (
    <I18nextProvider i18n={i18n}>
      <App>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/entities']}>
            <RegistrationProbe
              scope={registrationScope}
              workspaceId={workspaceId}
              timeZone={overrides.timeZone ?? 'Asia/Shanghai'}
              canWrite={overrides.canWrite ?? true}
              onApplied={overrides.onApplied ?? (() => undefined)}
            />
          </MemoryRouter>
        </QueryClientProvider>
      </App>
    </I18nextProvider>
  );
}

function RegistrationProbe({
  scope: registrationScope,
  workspaceId,
  timeZone,
  canWrite,
  onApplied
}: Required<RegistrationOverrides>) {
  const registration = useEntityRegistration({
    scope: registrationScope,
    workspaceId,
    timeZone,
    canWrite,
    onApplied
  });
  return <EntityRegistration registration={registration} />;
}

function entry(serviceName: string, index: number, patch: Partial<RegistrationEntry> = {}): RegistrationEntry {
  return {
    service: { serviceName, serviceNamespace: 'payments', environment: 'prod' },
    status: 'new',
    entityId: null,
    monitors: [{ id: 100 + index, name: `${serviceName}-monitor` }],
    monitorConflicts: 0,
    ...patch
  };
}

function rowCheckbox(serviceName: string) {
  const row = screen.getByText(serviceName).closest('tr');
  if (!row) throw new Error(`Missing row for ${serviceName}`);
  return within(row).getByRole('checkbox');
}

function expectRegistrationTag(serviceName: string, key: string, color: string) {
  const row = screen.getByRole('row', { name: new RegExp(serviceName) });
  const tag = within(row).getByText(i18n.t(key), { selector: '.ant-tag' });
  expect(tag).toHaveClass(`ant-tag-${color}`);
}
