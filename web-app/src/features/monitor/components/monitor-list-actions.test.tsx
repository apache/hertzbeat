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

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';

import { MonitorBulkActions, MonitorRowActions } from './monitor-list-actions';

describe('monitor list action permissions', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(cleanup);

  it('keeps guest rows read-only', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <MonitorRowActions
          monitor={{ id: 7, name: 'checkout', app: 'website', instance: 'prod', status: 1 }}
          open={vi.fn()}
          run={vi.fn()}
          disabled={false}
          canWrite={false}
          canDelete={false}
        />
      </I18nextProvider>
    );

    expect(screen.getByRole('button', { name: i18n.t('common.view') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('common.edit') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('monitorActions.copy') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('monitorActions.pause') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('monitorActions.delete') })).not.toBeInTheDocument();
  });

  it('opens secondary actions from the keyboard, skips delete for users and returns focus on Escape', async () => {
    renderRowActions(true, false);

    expect(screen.getByRole('button', { name: i18n.t('common.edit') })).toBeInTheDocument();
    const more = screen.getByRole('button', { name: 'More' });
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument();
    more.focus();
    fireEvent.keyDown(more, { key: 'ArrowDown', keyCode: 40 });
    const copy = await screen.findByRole('menuitem', { name: 'Copy' });
    expect(more).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(copy).toHaveFocus());
    const pause = screen.getByRole('menuitem', { name: 'Pause' });
    // Ant Menu checks layout visibility before moving focus. jsdom has no layout.
    for (const item of [copy, pause]) {
      vi.spyOn(item, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 32));
    }
    fireEvent.keyDown(copy, { key: 'ArrowDown', keyCode: 40, which: 40 });
    await waitFor(() => expect(pause).toHaveFocus());
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
    fireEvent.keyDown(pause, { key: 'Escape', keyCode: 27 });
    await waitFor(() => expect(more).toHaveFocus());
    expect(more).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens the current task directly and dispatches only one copy command on Enter', async () => {
    const run = vi.fn();
    const open = vi.fn();
    renderRowActions(true, false, run, open);

    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.view') }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.edit') }));
    expect(open.mock.calls).toEqual([
      [7, 'view'],
      [7, 'edit']
    ]);
    const more = screen.getByRole('button', { name: 'More' });
    more.focus();
    fireEvent.keyDown(more, { key: 'ArrowDown', keyCode: 40 });
    const copy = await screen.findByRole('menuitem', { name: 'Copy' });
    await waitFor(() => expect(copy).toHaveFocus());
    fireEvent.keyDown(copy, { key: 'Enter', keyCode: 13, which: 13 });
    expect(run.mock.calls).toEqual([['copy', [7]]]);
    await waitFor(() => expect(more).toHaveAttribute('aria-expanded', 'false'));
    expect(more).toHaveFocus();
  });

  it('lets an administrator cancel deletion without running a command', async () => {
    const run = vi.fn();
    renderRowActions(true, true, run);

    const more = screen.getByRole('button', { name: 'More' });
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog).toBeVisible());
    expect(dialog).toHaveTextContent(i18n.t('monitorActions.deleteConfirm'));
    expect(dialog).toHaveTextContent('checkout');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    fireEvent.click(cancel);
    await waitFor(() => expect(more).toHaveFocus());
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(run).not.toHaveBeenCalled();
  });

  it('keeps disabled rows from opening commands', () => {
    renderRowActions(true, true, vi.fn(), vi.fn(), true);
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('keeps user bulk actions writable but not administrative', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <MonitorBulkActions
          selectedIds={[7]}
          run={vi.fn()}
          exportSelected={vi.fn()}
          canWrite
          canDelete={false}
          canExport={false}
          clearSelection={vi.fn()}
          disabled={false}
        />
      </I18nextProvider>
    );

    expect(screen.getByRole('button', { name: i18n.t('monitorActions.enable') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('monitorActions.pause') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('monitorActions.delete') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('monitor.export.selected') })).not.toBeInTheDocument();
  });
});

function renderRowActions(canWrite: boolean, canDelete: boolean, run = vi.fn(), open = vi.fn(), disabled = false) {
  return render(
    <I18nextProvider i18n={i18n}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <MonitorRowActions
          monitor={{ id: 7, name: 'checkout', app: 'website', instance: 'prod', status: 1 }}
          open={open}
          run={run}
          disabled={disabled}
          canWrite={canWrite}
          canDelete={canDelete}
        />
      </ConfigProvider>
    </I18nextProvider>
  );
}
