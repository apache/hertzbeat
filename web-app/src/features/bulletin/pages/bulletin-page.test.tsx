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
import { afterEach, describe, expect, it, vi } from 'vitest';

import { requireDomElement } from '@/test/dom-element';

const controller = vi.hoisted(() => ({ useBulletinController: vi.fn() }));
vi.mock('../controller/bulletin-controller', () => controller);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
import { BulletinPage } from './bulletin-page';

describe('bulletin page', () => {
  afterEach(cleanup);

  it('uses the shared operational page, command, and result hierarchy', () => {
    const current = pageController();
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);

    const page = requireDomElement(document.querySelector('[data-hb-operational-page]'), 'Operational page');
    const header = requireDomElement(
      document.querySelector('[data-hb-operational-page-header]'),
      'Operational page header'
    );
    const commands = requireDomElement(
      document.querySelector('[data-hb-operational-command-bar]'),
      'Operational command bar'
    );
    const results = requireDomElement(
      document.querySelector('[data-hb-operational-result-region]'),
      'Operational result region'
    );
    expect(page).toContainElement(header);
    expect(page).toContainElement(commands);
    expect(page).toContainElement(results);
    expect(results).toContainElement(screen.getByText('Ops'));
  });

  it('uses compact shared loading evidence without exposing an empty table', () => {
    const current = pageController({ list: { kind: 'loading' } });
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);

    expect(screen.getByText('bulletin.loading').closest('[data-state]')).toHaveAttribute('data-state', 'loading');
    expect(document.querySelector('.ant-table')).not.toBeInTheDocument();
  });

  it('presents bulletins as the original card tabs instead of a separate definition table', () => {
    const current = pageController({ selectedId: 7 });
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);

    expect(screen.getByRole('tab', { name: 'Ops' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tablist')).not.toContainElement(screen.getByRole('button', { name: 'common.actions' }));
    expect(screen.queryByText('bulletin.creator')).not.toBeInTheDocument();
    expect(screen.queryByText('bulletin.updated')).not.toBeInTheDocument();
  });

  it('loads metrics for the first authoritative tab on initial entry', () => {
    const current = pageController();
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);

    expect(current.actions.select).toHaveBeenCalledWith(7);
  });
  it('handles the asynchronous refresh action at an explicit event boundary', () => {
    const current = pageController();
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);
    fireEvent.click(screen.getByRole('button', { name: 'common.refresh' }));

    expect(current.actions.refresh).toHaveBeenCalledOnce();
  });

  it('offers the Angular auto-refresh choices and keeps the selected cadence in controller memory', () => {
    const current = pageController();
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);
    const refreshSelect = screen.getByRole('combobox', { name: 'bulletin.autoRefresh.label' });
    expect(refreshSelect.closest('.ant-select')).toHaveTextContent('bulletin.autoRefresh.seconds');
    fireEvent.mouseDown(refreshSelect);
    fireEvent.click(screen.getByText('bulletin.autoRefresh.off'));

    expect(current.actions.setRefreshSeconds).toHaveBeenCalledWith(0);
  });

  it('keeps query drafting and explicit submission on the page controller boundary', () => {
    const current = pageController();
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);
    const search = screen.getByPlaceholderText('bulletin.search');
    fireEvent.change(search, { target: { value: 'gateway' } });
    fireEvent.keyDown(search, { key: 'Enter', code: 'Enter' });

    expect(current.actions.setSearch).toHaveBeenCalledWith('gateway');
    expect(current.actions.submitSearch).toHaveBeenCalledOnce();
  });

  it('selects metrics through keyboard-operable bulletin tabs', () => {
    const current = pageController({ list: { kind: 'ready', records: [record, record2], total: 2 } });
    controller.useBulletinController.mockReturnValue(current.value);
    render(<BulletinPage />);

    fireEvent.click(screen.getByRole('tab', { name: 'Database' }));

    expect(current.actions.select).toHaveBeenCalledWith(8);
  });

  it('selects the authoritative page and confirms one batch delete', async () => {
    const current = pageController({ selectedIds: [7] });
    controller.useBulletinController.mockReturnValue(current.value);
    render(<BulletinPage />);

    fireEvent.click(screen.getByRole('button', { name: 'common.actions' }));
    fireEvent.click(await screen.findByText('bulletin.deleteSelected'));
    const dialog = await screen.findByRole('dialog', { name: 'bulletin.deleteSelected' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'common.delete' }));

    expect(current.actions.removeMany).toHaveBeenCalledWith([7]);
  });

  it('keeps current edit and delete commands bound to the active Bulletin tab', async () => {
    const current = pageController({ selectedId: 7 });
    controller.useBulletinController.mockReturnValue(current.value);
    render(<BulletinPage />);

    fireEvent.click(screen.getByRole('button', { name: 'common.actions' }));
    fireEvent.click(await screen.findByText('common.edit'));
    expect(current.actions.edit).toHaveBeenCalledWith(7);

    fireEvent.click(screen.getByRole('button', { name: 'common.actions' }));
    fireEvent.click(await screen.findByText('bulletin.delete'));
    const dialog = await screen.findByRole('dialog', { name: 'bulletin.delete' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'common.delete' }));
    expect(current.actions.remove).toHaveBeenCalledWith(record);
  });

  it('clears authoritative batch selection when its modal is cancelled', async () => {
    const current = pageController({ selectedIds: [7] });
    controller.useBulletinController.mockReturnValue(current.value);
    render(<BulletinPage />);

    fireEvent.click(screen.getByRole('button', { name: 'common.actions' }));
    fireEvent.click(await screen.findByText('bulletin.deleteSelected'));
    const dialog = await screen.findByRole('dialog', { name: 'bulletin.deleteSelected' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'common.cancel' }));

    expect(current.actions.selectIds).toHaveBeenCalledWith([]);
  });

  it('does not admit selection or row commands while a write owns the editor', () => {
    const current = pageController({ command: 'saving', selectedId: 7 });
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);

    expect(screen.getByRole('button', { name: 'common.actions' })).toBeDisabled();
    expect(screen.getByPlaceholderText('bulletin.search')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'common.query' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'common.refresh' })).toBeDisabled();
    expect(screen.getByRole('tab', { name: 'Ops' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Ops' }));
    expect(current.actions.select).not.toHaveBeenCalled();
  });

  it('keeps retained proof recovery visible and retries only through its recovery action', () => {
    const current = pageController({
      draft: record,
      recovery: {
        stage: 'update-proof',
        draft: { ...record },
        failure: 'unavailable'
      }
    });
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);

    expect(screen.getByText('bulletin.save.unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'bulletin.create' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'common.actions' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'common.cancel' })).toBeDisabled();
    expect(screen.getByPlaceholderText('bulletin.search')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'common.query' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'common.refresh' })).toBeEnabled();
    expect(screen.getByRole('tab', { name: 'Ops' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
    expect(current.actions.retry).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'bulletin.recovery.stop' }));
    expect(current.actions.stopVerification).toHaveBeenCalledOnce();
  });

  it('shows a non-blocking stopped outcome until an explicit dismiss', () => {
    const current = pageController({
      draft: record,
      notice: {
        kind: 'proof-stopped',
        operation: 'delete',
        stage: 'delete-proof',
        ids: [7, 9],
        batch: true,
        count: 2
      }
    });
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);

    expect(screen.getByText('bulletin.recovery.deleteBatch')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'bulletin.create' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'common.actions' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'common.cancel' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'common.refresh' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
    expect(current.actions.close).toHaveBeenCalledOnce();
    expect(screen.getByText('bulletin.recovery.deleteBatch')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'bulletin.recovery.dismiss' }));
    expect(current.actions.dismissNotice).toHaveBeenCalledOnce();
  });

  it('keeps GUEST read controls and metrics selection while hiding every write and delete affordance', () => {
    const current = pageController({
      capabilities: { canRead: true, canWrite: false, canDelete: false },
      draft: record,
      list: { kind: 'ready', records: [record, record2], total: 2 },
      selectedId: 7,
      selectedIds: [7]
    });
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);

    expect(screen.getByPlaceholderText('bulletin.search')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'common.query' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'common.refresh' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Ops' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'bulletin.create' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'common.actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'common.save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'bulletin.deleteSelected' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Database' }));
    expect(current.actions.select).toHaveBeenCalledWith(8);
  });

  it('renders USER authoring while hiding administrator-only deletion', async () => {
    const current = pageController({
      capabilities: { canRead: true, canWrite: true, canDelete: false },
      draft: record,
      selectedId: 7,
      selectedIds: [7]
    });
    controller.useBulletinController.mockReturnValue(current.value);

    render(<BulletinPage />);

    expect(screen.getByRole('button', { name: 'bulletin.create' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'common.save' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Ops' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'common.actions' }));
    expect(await screen.findByText('common.edit')).toBeInTheDocument();
    expect(screen.queryByText('bulletin.delete')).not.toBeInTheDocument();
    expect(screen.queryByText('bulletin.deleteSelected')).not.toBeInTheDocument();
  });

  it('synchronously converges role presentation without removing legal metrics selection', () => {
    const admin = pageController({ selectedId: 7, selectedIds: [7] });
    controller.useBulletinController.mockReturnValue(admin.value);
    const page = render(<BulletinPage />);
    expect(screen.getByRole('button', { name: 'common.actions' })).toBeInTheDocument();

    const user = pageController({
      capabilities: { canRead: true, canWrite: true, canDelete: false },
      selectedId: 7
    });
    controller.useBulletinController.mockReturnValue(user.value);
    page.rerender(<BulletinPage />);
    expect(screen.getByRole('button', { name: 'common.actions' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Ops' })).toBeInTheDocument();

    const guest = pageController({
      capabilities: { canRead: true, canWrite: false, canDelete: false },
      selectedId: 7
    });
    controller.useBulletinController.mockReturnValue(guest.value);
    page.rerender(<BulletinPage />);
    expect(screen.queryByRole('button', { name: 'common.actions' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Ops' })).toBeInTheDocument();
  });

  it('renders only local permission keys for list, dependencies, and metrics failures', () => {
    const current = pageController({ draft: record });
    controller.useBulletinController.mockReturnValue({
      ...current.value,
      state: {
        ...current.value.state,
        dependencies: {
          ...current.value.state.dependencies,
          kind: 'permission'
        },
        list: { kind: 'permission' },
        metrics: { kind: 'permission' }
      }
    });

    render(<BulletinPage />);

    expect(screen.getByText('bulletin.list.permission')).toBeInTheDocument();
    expect(screen.getByText('bulletin.dependencies.permission')).toBeInTheDocument();
    expect(screen.queryByText('bulletin.metrics.permission')).not.toBeInTheDocument();
    expect(screen.queryByText('private authorization detail')).not.toBeInTheDocument();
  });
});

function pageController({
  capabilities = { canRead: true, canWrite: true, canDelete: true },
  command = 'idle',
  draft = null,
  notice = null,
  recovery = null,
  list = { kind: 'ready', records: [record], total: 1 },
  selectedId = null,
  selectedIds = []
}: {
  capabilities?: { canRead: boolean; canWrite: boolean; canDelete: boolean };
  command?: 'idle' | 'saving';
  draft?: typeof record | null;
  notice?: null | {
    kind: 'proof-stopped';
    operation: 'delete';
    stage: 'delete-proof';
    ids: readonly number[];
    batch: boolean;
    count: number;
  };
  recovery?: null | {
    stage: 'update-proof';
    draft: typeof record;
    failure: 'unavailable';
  };
  list?: { kind: 'loading' } | { kind: 'empty' } | { kind: 'ready'; records: (typeof record)[]; total: number };
  selectedId?: number | null;
  selectedIds?: number[];
} = {}) {
  const actions = {
    changePage: vi.fn(),
    close: vi.fn(),
    create: vi.fn(),
    dismissNotice: vi.fn(),
    edit: vi.fn(),
    refresh: vi.fn(),
    remove: vi.fn(),
    removeMany: vi.fn(),
    retry: vi.fn(),
    save: vi.fn(),
    select: vi.fn(),
    selectIds: vi.fn(),
    setSearch: vi.fn(),
    setRefreshSeconds: vi.fn(),
    stopVerification: vi.fn(),
    submitSearch: vi.fn(),
    updateDraft: vi.fn()
  };
  return {
    actions,
    value: {
      state: {
        capabilities,
        command,
        dependencies: {
          kind: 'ready',
          apps: [],
          fieldSelection: 'valid',
          metricTree: [],
          metrics: [],
          monitorSelection: 'valid',
          monitors: []
        },
        draft,
        list,
        metrics: { kind: 'idle' },
        notice,
        query: { search: '', pageIndex: 0, pageSize: 8 },
        recovery,
        refreshing: false,
        refreshSeconds: 30,
        search: '',
        selectedId,
        selectedIds
      },
      actions
    }
  };
}

const record = {
  id: 7,
  name: 'Ops',
  app: 'website',
  monitorIds: [1],
  fields: { responseTime: ['duration'] },
  creator: null,
  modifier: null,
  gmtCreate: null,
  gmtUpdate: '2026-07-17T16:41:46Z'
};

const record2 = {
  ...record,
  id: 8,
  name: 'Database',
  app: 'mysql'
};
