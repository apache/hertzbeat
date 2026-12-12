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
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CredentialField } from './credential-field';
import { BrowserPhaseFields } from './browser-phase-fields';
const fixture = vi.hoisted(() => ({ revoked: false, authorize: vi.fn(), profiles: vi.fn() }));
vi.mock('@/features/model-center/selection', () => ({ useModelProfileSelection: fixture.profiles }));
vi.mock('@flowgram.ai/free-layout-editor', () => ({ useCurrentEntity: () => ({ id: 'login' }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/features/credentials', async () => ({
  ...(await import('../../credentials/model/credential-binding')),
  useCredentialTargets: () => ({ busy: false, error: undefined, authorize: fixture.authorize }),
  useBrowserSessionCatalog: () => ({
    data: {
      encryptionReady: true,
      sessions: [
        {
          id: 'saved-session',
          name: 'Saved login',
          status: 'AUTH_REQUIRED',
          targetOrigin: 'https://site.invalid'
        }
      ]
    }
  }),
  useBrowserSessionLauncher: () => ({ busy: false }),
  useCredentialCatalog: () => ({ data: { items: [] }, isPending: false, isError: false }),
  useCredentialRevision: () => ({
    data: {
      reference: 'cred:00000000-0000-4000-8000-000000000001@1',
      name: 'Pinned revision',
      accountMask: 's***',
      version: 1,
      targetOrigin: 'https://fixture.invalid:443',
      revoked: fixture.revoked
    },
    isError: false
  })
}));
afterEach(cleanup);
it('shows the pinned metadata even when the latest catalog does not contain that revision', () => {
  fixture.revoked = false;
  render(
    <CredentialField
      data={{
        credentialRef: 'cred:00000000-0000-4000-8000-000000000001@1',
        targetUrl: 'https://fixture.invalid/login'
      }}
      update={vi.fn()}
    />
  );
  expect(screen.getByText('Pinned revision · s*** · v1')).toBeInTheDocument();
  expect(screen.queryByText('credentials.errors.CREDENTIAL_REVOKED')).not.toBeInTheDocument();
});
it('shows revocation without exposing a decrypted credential', () => {
  fixture.revoked = true;
  render(
    <CredentialField
      data={{
        credentialRef: 'cred:00000000-0000-4000-8000-000000000001@1',
        targetUrl: 'https://fixture.invalid/login'
      }}
      update={vi.fn()}
    />
  );
  expect(screen.getByText('credentials.errors.CREDENTIAL_REVOKED')).toBeInTheDocument();
  expect(screen.getByText('Pinned revision · s*** · v1 · credentials.revoked')).toBeInTheDocument();
});

it('defaults new references to automatic discovery without asking for selectors', () => {
  render(<CredentialField data={{ credentialRef: 'cred:00000000-0000-4000-8000-000000000001@1' }} update={vi.fn()} />);
  expect(screen.getByRole('combobox', { name: 'credentials.login.mode' })).toBeInTheDocument();
  expect(screen.getByLabelText('credentials.login.readyText')).toBeInTheDocument();
  expect(screen.queryByLabelText('credentials.login.usernameLabel')).not.toBeInTheDocument();
});
it('preserves manual field labels in existing definitions', () => {
  render(
    <CredentialField
      data={{ credentialRef: 'cred:00000000-0000-4000-8000-000000000001@1', usernameLabel: 'Account' }}
      update={vi.fn()}
    />
  );
  expect(screen.getByLabelText('credentials.login.usernameLabel')).toHaveValue('Account');
});

it('lets an operator choose and clear an optional vision profile on a saved session', () => {
  fixture.profiles.mockReturnValue({ options: [{ value: 'vision@2', label: 'Fixture vision' }] });
  const data = { sessionRef: 'saved-session', credentialRef: 'cred:linked', targetUrl: 'https://site.invalid/login' };
  const update = vi.fn();
  const view = render(<BrowserPhaseFields type="signIn" data={data} update={update} />);
  const profile = screen.getByRole('combobox', { name: 'modelCenter.profiles' });
  expect(profile).toHaveAttribute('aria-required', 'false');
  expect(fixture.profiles).toHaveBeenLastCalledWith('VISION', false);
  expect(update).not.toHaveBeenCalled();
  expect(screen.getByText('sessions.status.AUTH_REQUIRED')).toBeVisible();
  expect(screen.getByRole('button', { name: 'sessions.manualBrowser.open' })).toBeEnabled();
  expect(screen.queryByLabelText('credentials.login.mode')).toBeNull();
  fireEvent.mouseDown(profile);
  expect(fixture.profiles).toHaveBeenLastCalledWith('VISION', true);
  fireEvent.click(screen.getByText('Fixture vision', { selector: '.ant-select-item-option-content' }));
  expect(update).toHaveBeenLastCalledWith({ modelProfile: 'vision@2' });
  view.rerender(<BrowserPhaseFields type="signIn" data={{ ...data, modelProfile: 'vision@2' }} update={update} />);
  const clear = profile.closest('.ant-select')!.querySelector('.ant-select-clear')!;
  fireEvent.mouseDown(clear);
  expect(update).toHaveBeenLastCalledWith({ modelProfile: undefined });
});

it('requires a vision profile only for model-assisted credential discovery', () => {
  fixture.profiles.mockReturnValue({ options: [] });
  const data = { credentialRef: 'cred:00000000-0000-4000-8000-000000000001@1', readyText: 'Welcome' };
  const update = vi.fn();
  const view = render(<BrowserPhaseFields type="signIn" data={data} update={update} />);
  const profile = screen.getByRole('combobox', { name: 'modelCenter.profiles' });
  expect(profile).toHaveAttribute('aria-required', 'true');
  view.rerender(<BrowserPhaseFields type="signIn" data={{ ...data, loginMode: 'manual' }} update={update} />);
  expect(profile).toHaveAttribute('aria-required', 'false');
  expect(screen.getByLabelText('credentials.login.usernameLabel')).toBeInTheDocument();
  expect(update).not.toHaveBeenCalled();
});

it('does not apply an authorization reply after the selected target has changed', async () => {
  fixture.revoked = false;
  let complete: (value: { reference: string }) => void = () => undefined;
  fixture.authorize.mockReturnValueOnce(
    new Promise(resolve => {
      complete = resolve;
    })
  );
  const update = vi.fn();
  const data = {
    credentialRef: 'cred:00000000-0000-4000-8000-000000000001@1',
    targetUrl: 'https://second.invalid/login'
  };
  const view = render(<CredentialField data={data} update={update} />);
  fireEvent.click(screen.getByRole('button', { name: 'credentials.authorizeTarget' }));
  fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
  expect(fixture.authorize).toHaveBeenCalledWith(data.credentialRef, data.targetUrl);
  view.rerender(<CredentialField data={{ ...data, targetUrl: 'https://third.invalid/login' }} update={update} />);
  await act(async () => {
    complete({ reference: 'grant:00000000-0000-4000-8000-000000000002' });
    await Promise.resolve();
  });
  expect(update).not.toHaveBeenCalled();
});
