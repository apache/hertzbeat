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
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App, ConfigProvider } from 'antd';
import type { Credential } from '@/features/credentials';
import { RecordingCredentialDialogPage as RecordingCredentialDialog } from '../pages/recording-credential-dialog';
import { authorizeCredentialTarget, loadCredentials, saveCredential } from '../../credentials/api/credential-api';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../credentials/api/credential-api', () => ({
  loadCredentials: vi.fn(),
  saveCredential: vi.fn(),
  loadCredentialRevision: vi.fn(),
  revokeCredential: vi.fn(),
  authorizeCredentialTarget: vi.fn(),
  revokeCredentialTarget: vi.fn()
}));
const fixture: Credential = {
  id: '00000000-0000-4000-8000-000000000001',
  reference: 'cred:00000000-0000-4000-8000-000000000001@1',
  version: 1,
  name: 'Fixture login',
  kind: 'WEB_LOGIN',
  targetOrigin: '',
  accountMask: 's***',
  revoked: false,
  updatedAt: 1,
  bindings: []
};
const target = 'https://fixture.invalid/login';
const grant = {
  reference: 'grant:00000000-0000-4000-8000-000000000001',
  targetOrigin: 'https://fixture.invalid',
  revoked: false
};
let catalog: Credential[];
beforeEach(() => {
  vi.resetAllMocks();
  catalog = [{ ...fixture }];
  vi.mocked(loadCredentials).mockImplementation(() =>
    Promise.resolve({ encryptionReady: true, items: catalog.map(item => ({ ...item, bindings: item.bindings ?? [] })) })
  );
});
afterEach(cleanup);
function setup(save = vi.fn<() => Promise<void>>().mockResolvedValue(undefined), error?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const close = vi.fn();
  const content = (destination: string) => (
    <QueryClientProvider client={client}>
      <App>
        <ConfigProvider theme={{ token: { motion: false } }}>
          <RecordingCredentialDialog open close={close} target={destination} busy={false} save={save} error={error} />
        </ConfigProvider>
      </App>
    </QueryClientProvider>
  );
  const view = render(content(target));
  return {
    ...view,
    save,
    close,
    changeTarget: (destination: string) => view.rerender(content(destination))
  };
}
async function choose() {
  await waitFor(() => expect(loadCredentials).toHaveBeenCalled());
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'inspection.credentialRef' }));
  fireEvent.click(await screen.findByText('Fixture login · s*** · v1'));
}
it('requires explicit selection and authorization without collecting private values in the association form', async () => {
  setup();
  await choose();
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' })).toBeDisabled();
  expect(screen.queryByLabelText('credentials.password')).not.toBeInTheDocument();
  expect(authorizeCredentialTarget).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'credentials.authorizeTarget' }));
  expect(authorizeCredentialTarget).not.toHaveBeenCalled();
  vi.mocked(authorizeCredentialTarget).mockImplementation(() => {
    catalog = [{ ...fixture, bindings: [grant] }];
    return Promise.resolve(grant);
  });
  fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
  await waitFor(() => expect(authorizeCredentialTarget).toHaveBeenCalledWith(fixture.reference, target));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' })).toBeEnabled()
  );
});
it('submits references and explicit manual labels, blocks repeated save, and shows concrete failure', async () => {
  catalog = [{ ...fixture, bindings: [grant] }];
  let reject: (error: Error) => void = () => undefined;
  const save = vi.fn<() => Promise<void>>().mockImplementation(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      })
  );
  setup(save);
  await choose();
  fireEvent.mouseDown(screen.getByLabelText('credentials.login.mode'));
  fireEvent.click(await screen.findByText('credentials.login.manual'));
  for (const [field, value] of Object.entries({
    usernameLabel: 'Account',
    passwordLabel: 'Password',
    submitLabel: 'Sign in',
    readyText: 'Dashboard'
  }))
    fireEvent.change(screen.getByLabelText(`credentials.login.${field}`), { target: { value } });
  const button = screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith({
    credentialRef: fixture.reference,
    credentialBindingRef: grant.reference,
    loginMode: 'manual',
    usernameLabel: 'Account',
    passwordLabel: 'Password',
    submitLabel: 'Sign in',
    readyText: 'Dashboard'
  });
  await act(async () => {
    reject(new Error('CREDENTIAL_REVOKED'));
    await Promise.resolve();
  });
  expect(screen.getByText('credentials.errors.CREDENTIAL_REVOKED')).toBeInTheDocument();
});
it('creates through the existing private editor but does not implicitly grant or associate the new credential', async () => {
  const { save } = setup();
  await waitFor(() => expect(screen.getByRole('button', { name: 'credentials.create' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'credentials.create' }));
  vi.mocked(saveCredential).mockResolvedValue({ ...fixture, bindings: [] });
  fireEvent.change(screen.getByLabelText('credentials.name'), { target: { value: 'Fixture login' } });
  fireEvent.change(screen.getByLabelText('credentials.username'), { target: { value: 'synthetic-account' } });
  fireEvent.change(screen.getByLabelText('credentials.password'), { target: { value: 'synthetic-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  await waitFor(() => expect(screen.queryByLabelText('credentials.password')).not.toBeInTheDocument());
  expect(saveCredential).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'Fixture login',
      username: 'synthetic-account',
      password: 'synthetic-password',
      expectedVersion: 0
    }),
    undefined
  );
  expect(authorizeCredentialTarget).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' })).toBeDisabled();
});

it('clears a selected grant and entered login labels when the target changes', async () => {
  catalog = [{ ...fixture, bindings: [grant] }];
  const view = setup();
  await choose();
  fireEvent.change(screen.getByLabelText('credentials.login.readyText'), { target: { value: 'Dashboard' } });
  view.changeTarget('https://other.invalid/login');
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' })).toBeDisabled();
  expect(screen.getByLabelText('credentials.login.readyText')).toHaveValue('');
  expect(authorizeCredentialTarget).not.toHaveBeenCalled();
});
it('does not associate without successful text validation', async () => {
  catalog = [{ ...fixture, bindings: [grant] }];
  const { save } = setup();
  await choose();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' }));
  await waitFor(() => expect(document.querySelector('.ant-form-item-explain-error')).not.toBeNull());
  expect(save).not.toHaveBeenCalled();
});
it('reports authorization failure and keeps association disabled', async () => {
  setup();
  await choose();
  vi.mocked(authorizeCredentialTarget).mockRejectedValue(new Error('CREDENTIAL_REVOKED'));
  fireEvent.click(screen.getByRole('button', { name: 'credentials.authorizeTarget' }));
  fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
  expect(await screen.findByText('credentials.errors.CREDENTIAL_REVOKED')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' })).toBeDisabled();
});

it('drops all manual labels when switching back to automatic discovery', async () => {
  catalog = [{ ...fixture, bindings: [grant] }];
  const { save } = setup();
  await choose();
  fireEvent.mouseDown(screen.getByLabelText('credentials.login.mode'));
  fireEvent.click(await screen.findByText('credentials.login.manual'));
  for (const field of ['usernameLabel', 'passwordLabel', 'submitLabel'])
    fireEvent.change(screen.getByLabelText(`credentials.login.${field}`), { target: { value: 'Previous label' } });
  fireEvent.mouseDown(screen.getByLabelText('credentials.login.mode'));
  fireEvent.click(await screen.findByText('credentials.login.ai'));
  fireEvent.change(screen.getByLabelText('credentials.login.readyText'), { target: { value: 'Dashboard' } });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith({
    credentialRef: fixture.reference,
    credentialBindingRef: grant.reference,
    loginMode: 'ai',
    readyText: 'Dashboard'
  });
});

it('uses the explicit authorization response for a newly created credential when catalog refresh fails', async () => {
  catalog = [];
  const { save } = setup();
  await waitFor(() => expect(screen.getByRole('button', { name: 'credentials.create' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'credentials.create' }));
  vi.mocked(saveCredential).mockResolvedValue({ ...fixture, bindings: [] });
  for (const [field, value] of Object.entries({
    name: 'Fixture login',
    username: 'synthetic-account',
    password: 'synthetic-password'
  }))
    fireEvent.change(screen.getByLabelText(`credentials.${field}`), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  await waitFor(() => expect(screen.queryByLabelText('credentials.password')).not.toBeInTheDocument());
  vi.mocked(authorizeCredentialTarget).mockImplementation(() => {
    vi.mocked(loadCredentials).mockRejectedValue(new Error('CREDENTIAL_CATALOG_UNAVAILABLE'));
    return Promise.resolve(grant);
  });
  fireEvent.click(screen.getByRole('button', { name: 'credentials.authorizeTarget' }));
  fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
  expect(await screen.findByText('credentials.errors.CREDENTIAL_CATALOG_UNAVAILABLE')).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' })).toBeEnabled()
  );
  fireEvent.change(screen.getByLabelText('credentials.login.readyText'), { target: { value: 'Dashboard' } });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      credentialRef: fixture.reference,
      credentialBindingRef: grant.reference,
      loginMode: 'ai',
      readyText: 'Dashboard'
    })
  );
});

it.each([
  ['INVALID_CREDENTIAL_BINDING', 'credentials.errors.INVALID_CREDENTIAL_BINDING'],
  ['Network connection refused', 'credentials.errors.REQUEST_FAILED']
])('presents an understandable association failure for %s', async (message, key) => {
  catalog = [{ ...fixture, bindings: [grant] }];
  const save = vi.fn<() => Promise<void>>().mockRejectedValue(new Error(message));
  setup(save);
  await choose();
  fireEvent.change(screen.getByLabelText('credentials.login.readyText'), { target: { value: 'Dashboard' } });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' }));
  expect(await screen.findByText(key)).toBeInTheDocument();
  expect(screen.queryByText(message)).not.toBeInTheDocument();
});

it('keeps the workspace conflict visible alongside the current association error and clears edited input errors', async () => {
  catalog = [{ ...fixture, bindings: [grant] }];
  setup(
    vi.fn<() => Promise<void>>().mockRejectedValue(new Error('CREDENTIAL_REVOKED')),
    'inspection.recorder.conflict'
  );
  await choose();
  fireEvent.change(screen.getByLabelText('credentials.login.readyText'), { target: { value: 'Dashboard' } });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' }));
  expect(await screen.findByText('credentials.errors.CREDENTIAL_REVOKED')).toBeInTheDocument();
  expect(screen.getByText('inspection.recorder.conflict')).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByLabelText('credentials.login.mode'));
  fireEvent.click(await screen.findByText('credentials.login.manual'));
  expect(screen.queryByText('credentials.errors.CREDENTIAL_REVOKED')).not.toBeInTheDocument();
  expect(screen.getByText('inspection.recorder.conflict')).toBeInTheDocument();
});

it('does not attribute a failed authorization to a newly selected saved credential', async () => {
  catalog = [
    { ...fixture },
    { ...fixture, reference: 'cred:00000000-0000-4000-8000-000000000002@1', name: 'Second fixture', bindings: [grant] }
  ];
  setup();
  await choose();
  vi.mocked(authorizeCredentialTarget).mockRejectedValue(new Error('CREDENTIAL_REVOKED'));
  fireEvent.click(screen.getByRole('button', { name: 'credentials.authorizeTarget' }));
  fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
  expect(await screen.findByText('credentials.errors.CREDENTIAL_REVOKED')).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'inspection.credentialRef' }));
  fireEvent.click(await screen.findByText('Second fixture · s*** · v1'));
  expect(screen.queryByText('credentials.errors.CREDENTIAL_REVOKED')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' })).toBeEnabled();
});
