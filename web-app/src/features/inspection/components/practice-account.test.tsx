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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import catalog from '@/assets/i18n/zh-tw.json';
import type { Credential } from '@/features/credentials';
import { loadCredentials, saveCredential, authorizeCredentialTarget } from '../../credentials/api/credential-api';
import { PracticeAccount } from '../pages/practice-account';
import { sampleLogin } from '../controller/practice-account';
import { practiceOrigin } from '../model/inspection-practice';
import type { RecordingWorkspaceView } from '../model/recording-workspace';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { value?: string }) =>
      key === 'inspection.practice.fieldHint' ? key + ' ' + options?.value : key
  })
}));
const session = vi.hoisted(() => ({ username: 'operator', workspaceId: 'fixture' }));
vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session }) }));
vi.mock('../../credentials/api/credential-api', async original => ({
  ...(await original<typeof import('../../credentials/api/credential-api')>()),
  loadCredentials: vi.fn(),
  saveCredential: vi.fn(),
  authorizeCredentialTarget: vi.fn()
}));
const account = {
  id: 'sample',
  name: 'QA operator',
  version: 1,
  kind: 'WEB_LOGIN' as const,
  revoked: false,
  reference: 'sample@1',
  targetOrigin: '',
  accountMask: 'o***',
  updatedAt: 1,
  bindings: []
};
const grant = { reference: 'grant', targetOrigin: practiceOrigin + ':80', revoked: false };
let accounts: Credential[];
beforeEach(() => {
  vi.clearAllMocks();
  session.username = 'operator';
  sessionStorage.clear();
  accounts = [];
  vi.mocked(loadCredentials).mockImplementation(() =>
    Promise.resolve({
      encryptionReady: true,
      items: accounts.map(item => ({ ...item, bindings: item.bindings ?? [] }))
    })
  );
  vi.mocked(saveCredential).mockImplementation(() => {
    accounts.push(account);
    return Promise.resolve(account);
  });
  vi.mocked(authorizeCredentialTarget).mockResolvedValue(grant);
});
afterEach(cleanup);
function setup(recordingId = 'recording', runId = 'run') {
  const bind = vi.fn().mockResolvedValue(undefined);
  const fill = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const state = {
    draft: { id: recordingId, content: { recording: { runId } } },
    browser: { continuity: 1, page: { status: 'live', frame: { id: 'doc', leaseId: 'lease' } } },
    saveCredential: bind,
    fillCredential: fill
  } as unknown as RecordingWorkspaceView;
  const form = (enabled: boolean) => (
    <QueryClientProvider client={client}>
      <PracticeAccount state={state} enabled={enabled} locale="zh-TW" />
    </QueryClientProvider>
  );
  const view = render(form(true));
  return { bind, fill, unmount: view.unmount, refresh: (enabled: boolean) => view.rerender(form(enabled)) };
}
async function enterSample() {
  const field = (name: string) => screen.getByLabelText('inspection.practice.' + name);
  await screen.findByLabelText('inspection.practice.name');
  expect(field('username')).toHaveValue('');
  expect(field('password')).toHaveValue('');
  fireEvent.change(field('name'), { target: { value: account.name } });
  fireEvent.change(field('username'), { target: { value: sampleLogin.username } });
  fireEvent.change(field('password'), { target: { value: sampleLogin.password } });
}
const action = () => screen.getByRole('button', { name: 'inspection.practice.saveUse' });
it('guides each empty field with only its fixed public example and waits for explicit consent', async () => {
  const { bind, fill } = setup();
  const username = await screen.findByLabelText('inspection.practice.username');
  const password = screen.getByLabelText('inspection.practice.password');
  expect(await screen.findByText('inspection.practice.fieldHint ' + sampleLogin.username)).toBeVisible();
  expect(username).toHaveAttribute('data-practice-tour-active', 'username');
  fireEvent.change(username, { target: { value: 'different-input' } });
  expect(document.querySelector('[data-practice-tour]')).not.toHaveTextContent('different-input');
  fireEvent.change(username, { target: { value: sampleLogin.username } });
  expect(await screen.findByText('inspection.practice.fieldHint ' + sampleLogin.password)).toBeVisible();
  expect(password).toHaveAttribute('data-practice-tour-active', 'password');
  fireEvent.change(password, { target: { value: sampleLogin.password } });
  fireEvent.click(await screen.findByText('inspection.practice.accountConsent'));
  expect(action()).toHaveAttribute('data-practice-tour-active', 'save-account');
  expect(saveCredential).not.toHaveBeenCalled();
  expect(authorizeCredentialTarget).not.toHaveBeenCalled();
  expect(bind).not.toHaveBeenCalled();
  expect(fill).not.toHaveBeenCalled();
});
it('uses one consent, retains the created revision and grant on failures, and never fills from the form', async () => {
  vi.mocked(authorizeCredentialTarget).mockRejectedValueOnce(new Error('CREDENTIAL_ADMIN_REQUIRED'));
  const { bind, fill } = setup();
  bind.mockRejectedValueOnce(new Error('inspection.recorder.fill.STALE'));
  await enterSample();
  expect(saveCredential).not.toHaveBeenCalled();
  fireEvent.click(action());
  expect(await screen.findByText('inspection.practice.savedRetry')).toBeVisible();
  expect(saveCredential).toHaveBeenCalledExactlyOnceWith({
    ...sampleLogin,
    kind: 'WEB_LOGIN',
    name: account.name,
    expectedVersion: 0
  });
  expect(bind).not.toHaveBeenCalled();
  await waitFor(() => expect(action()).toBeEnabled());
  fireEvent.click(action());
  expect(await screen.findByText('inspection.practice.grantedRetry')).toBeVisible();
  await waitFor(() => expect(action()).toBeEnabled());
  fireEvent.click(action());
  await waitFor(() => expect(bind).toHaveBeenCalledTimes(2));
  expect(bind).toHaveBeenLastCalledWith({
    ...catalog.inspection.practice.siteFields,
    loginMode: 'manual',
    credentialRef: account.reference,
    credentialBindingRef: grant.reference
  });
  expect(authorizeCredentialTarget).toHaveBeenCalledTimes(2);
  expect(saveCredential).toHaveBeenCalledOnce();
  expect(fill).not.toHaveBeenCalled();
});
it('requires deliberate selection of a previously authorized practice-only account', async () => {
  accounts = [
    { ...account, bindings: [grant] },
    { ...account, id: 'other', reference: 'other@1', name: 'Other site', targetOrigin: 'https://other.example' }
  ];
  const { bind, fill } = setup();
  const picker = await screen.findByRole('combobox');
  await waitFor(() =>
    expect(document.querySelector('[data-practice-tour]')).toHaveAttribute('data-practice-tour', 'new-account')
  );
  expect(picker).toHaveAccessibleDescription('inspection.practice.returningHint');
  expect(screen.getByText('inspection.practice.chooseAccount')).toBeVisible();
  expect(action()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.practice.newAccount' }));
  await waitFor(() =>
    expect(document.querySelector('[data-practice-tour]')).toHaveAttribute('data-practice-tour', 'username')
  );
  expect(screen.queryByText('inspection.practice.returningHint')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.practice.savedAccount' }));
  fireEvent.mouseDown(screen.getByRole('combobox'));
  await waitFor(() => expect(document.querySelector('[data-practice-tour]')).toBeNull());
  expect(screen.queryByText('Other site')).toBeNull();
  fireEvent.click(await screen.findByText(account.name));
  await waitFor(() =>
    expect(document.querySelector('[data-practice-tour]')).toHaveAttribute('data-practice-tour', 'save-account')
  );
  expect(screen.queryByText('inspection.practice.returningHint')).toBeNull();
  expect(bind).not.toHaveBeenCalled();
  fireEvent.click(action());
  await waitFor(() => expect(bind).toHaveBeenCalledOnce());
  expect(saveCredential).not.toHaveBeenCalled();
  expect(authorizeCredentialTarget).not.toHaveBeenCalled();
  expect(fill).not.toHaveBeenCalled();
});
it('keeps an unfinished form through a frame gap and stops a consent chain on loss of control', async () => {
  let complete!: (value: typeof account) => void;
  vi.mocked(saveCredential).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        complete = resolve;
      })
  );
  const { bind, refresh } = setup();
  await enterSample();
  refresh(false);
  expect(action()).toBeDisabled();
  expect(screen.getByLabelText('inspection.practice.name')).toHaveValue(account.name);
  refresh(true);
  fireEvent.click(action());
  await waitFor(() => expect(saveCredential).toHaveBeenCalledOnce());
  refresh(false);
  complete(account);
  expect(await screen.findByText('inspection.practice.savedRetry')).toBeVisible();
  expect(authorizeCredentialTarget).not.toHaveBeenCalled();
  expect(bind).not.toHaveBeenCalled();
});
it('recovers only the consenting owner, recording and run after remount', async () => {
  vi.mocked(authorizeCredentialTarget).mockRejectedValueOnce(new Error('CREDENTIAL_ADMIN_REQUIRED'));
  const first = setup();
  await enterSample();
  fireEvent.click(action());
  expect(await screen.findByText('inspection.practice.savedRetry')).toBeVisible();
  first.unmount();
  for (const [owner, id, run] of [
    ['operator', 'other', 'run'],
    ['operator', 'recording', 'other'],
    ['other', 'recording', 'run']
  ] as const) {
    session.username = owner;
    const view = setup(id, run);
    expect(await screen.findByLabelText('inspection.practice.username')).toHaveValue('');
    expect(screen.queryByText(account.name)).toBeNull();
    view.unmount();
  }
  session.username = 'operator';
  const restored = setup();
  expect(await screen.findByText(account.name)).toBeVisible();
  expect(authorizeCredentialTarget).toHaveBeenCalledOnce();
  expect(restored.bind).not.toHaveBeenCalled();
  fireEvent.click(action());
  await waitFor(() => expect(restored.bind).toHaveBeenCalledOnce());
  expect(saveCredential).toHaveBeenCalledOnce();
});
