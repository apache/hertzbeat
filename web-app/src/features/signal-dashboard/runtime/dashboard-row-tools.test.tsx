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

import { ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { previewDashboardAction, sendDashboardAction } from '../api/dashboard-actions-api';
import type { DashboardPanelRuntimeProps } from '../model/dashboard-panel-runtime-model';
import { DashboardRowTools } from './dashboard-row-tools';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/features/explore', () => ({ buildExplorePath: vi.fn() }));
vi.mock('../api/dashboard-actions-api', () => ({ previewDashboardAction: vi.fn(), sendDashboardAction: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const action = {
  name: 'Create ticket',
  confirmMessage: 'Check priority',
  type: 'webhook',
  method: 'POST',
  url: 'https://example.invalid/path'
};
const item = { labels: { zone: 'west', nested: { a: 1 } }, value: 0, off: false, nullable: null, invalid: Number.NaN };
const row = { zone: 'west', value: 0, off: false, nullable: null };
const access = { key: 'custom', revision: 0, editing: false, canWrite: true };
function show(policy: DashboardPanelRuntimeProps['rowAccess'], selection: unknown[] = [item]) {
  const props = {
    panelId: 'events',
    panel: {
      spec: { plugin: { kind: 'Table', spec: { actions: { actionsList: [{ ...action, enabled: false }, action] } } } }
    },
    timeWindow: { from: 100, to: 200 },
    rowAccess: policy
  } as unknown as DashboardPanelRuntimeProps;
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <DashboardRowTools props={props} selection={selection} />
    </ConfigProvider>
  );
}
it.each([
  { policy: { ...access, canWrite: false }, rows: [item] },
  { policy: { ...access, revision: undefined }, rows: [item] },
  { policy: undefined, rows: [item] },
  { policy: access, rows: [] },
  { policy: access, rows: [item, item] }
])('requires one row, write permission and a saved revision or editor', ({ policy, rows }) => {
  show(policy, rows);
  expect(screen.queryByRole('button', { name: action.name })).toBeNull();
  expect(previewDashboardAction).not.toHaveBeenCalled();
  expect(sendDashboardAction).not.toHaveBeenCalled();
});
it.each([false, true])('previews only safe scalar fields and waits for confirmation (draft %s)', async editing => {
  vi.mocked(previewDashboardAction).mockResolvedValue({ url: action.url, method: 'POST', headers: {}, body: 'queued' });
  vi.mocked(sendDashboardAction).mockResolvedValue({ status: 200, elapsedMs: 3, result: { accepted: 'yes' } });
  const payload = editing
    ? { action, row }
    : { dashboardKey: 'custom', revision: 0, panelId: 'events', actionIndex: 1, row };
  show({ ...access, editing });
  fireEvent.click(screen.getByRole('button', { name: action.name }));
  expect(previewDashboardAction).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'signalDashboard.previewRequest' }));
  await waitFor(() => expect(screen.getByText('Check priority')).toBeVisible());
  expect(previewDashboardAction).toHaveBeenCalledWith(payload);
  expect(sendDashboardAction).not.toHaveBeenCalled();
  const name = editing ? 'signalDashboard.sendTest' : 'signalDashboard.executeAction';
  const submit = screen.getByRole('button', { name });
  fireEvent.click(submit);
  fireEvent.click(submit);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('accepted'));
  expect(screen.getByRole('status')).toHaveFocus();
  expect(sendDashboardAction).toHaveBeenCalledExactlyOnceWith(payload);
  expect(screen.queryByRole('button', { name })).toBeNull();
});
it('cannot confirm after a rejected preview', async () => {
  vi.mocked(previewDashboardAction).mockRejectedValue(new Error('conflict'));
  show(access);
  fireEvent.click(screen.getByRole('button', { name: action.name }));
  fireEvent.click(await screen.findByRole('button', { name: 'signalDashboard.previewRequest' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('signalDashboard.previewFailed');
  expect(screen.queryByRole('button', { name: 'signalDashboard.executeAction' })).toBeNull();
  expect(sendDashboardAction).not.toHaveBeenCalled();
});
