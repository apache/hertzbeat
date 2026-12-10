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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelCenterPage } from './model-center-page';

const model = vi.hoisted(() => ({
  providers: { phase: 'loading', view: { providers: [] as { uid: string }[] }, actions: { reload: vi.fn() } },
  profiles: { data: [] as unknown[] | undefined, isError: false, refetch: vi.fn() },
  verifications: { data: [] as unknown[] | undefined, isPending: false, isError: false, refetch: vi.fn() },
  families: { refetch: vi.fn() },
  edit: vi.fn(),
  testing: undefined as string | undefined,
  test: vi.fn(),
  testError: undefined as string | undefined
}));
vi.mock('../controller/use-model-center-controller', () => ({ useModelCenterController: () => model }));
vi.mock('@/features/ai-workspace', () => ({ AgentProviderContent: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
afterEach(cleanup);

it('opens providers first and gates model creation on a successful provider read', () => {
  const page = () => (
    <MemoryRouter>
      <ModelCenterPage />
    </MemoryRouter>
  );
  const view = render(page());
  const providerTab = () => screen.getByRole('tab', { name: 'modelCenter.providers' });
  expect(providerTab()).toHaveAttribute('aria-selected', 'true');
  const profiles = () => fireEvent.click(screen.getByRole('tab', { name: 'modelCenter.profiles' }));
  profiles();
  for (const phase of ['loading', 'error']) {
    model.providers.phase = phase;
    view.rerender(page());
    expect(screen.queryByRole('button', { name: 'modelCenter.configureProvider' })).toBeNull();
    expect(screen.getByRole('button', { name: 'modelCenter.create' })).toBeDisabled();
  }
  model.providers.phase = 'ready';
  view.rerender(page());
  fireEvent.click(screen.getByRole('button', { name: 'modelCenter.configureProvider' }));
  expect(providerTab()).toHaveAttribute('aria-selected', 'true');
  model.providers.view.providers = [{ uid: 'provider' }];
  view.rerender(page());
  profiles();
  fireEvent.click(screen.getByRole('button', { name: 'modelCenter.create' }));
  expect(model.edit).toHaveBeenCalledWith(null);
});

it('keeps a failed initial profile read distinct from an empty catalog', () => {
  model.profiles.data = undefined;
  model.profiles.isError = true;
  model.verifications.data = [];
  model.verifications.isError = false;
  try {
    render(
      <MemoryRouter>
        <ModelCenterPage />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('tab', { name: 'modelCenter.profiles' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('modelCenter.noProfiles')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
    expect(model.profiles.refetch).toHaveBeenCalledOnce();
  } finally {
    model.profiles.data = [];
    model.profiles.isError = false;
  }
});

it('reports an unavailable verification history without treating profiles as empty', () => {
  model.verifications.refetch.mockClear();
  model.profiles.data = [
    {
      revisionId: 'profile@1',
      profileId: 'profile',
      version: 1,
      name: 'Fixture profile',
      providerUid: 'provider',
      providerType: 'openai-compatible',
      baseUrl: 'https://model.example/v1',
      model: 'fixture-model',
      capability: 'LANGUAGE',
      credentialConfigured: true,
      credentialRevoked: false,
      verificationStatus: 'UNVERIFIED',
      createdAt: 1
    }
  ];
  model.profiles.isError = false;
  model.verifications.data = undefined;
  model.verifications.isError = true;
  try {
    render(
      <MemoryRouter>
        <ModelCenterPage />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('tab', { name: 'modelCenter.profiles' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('modelCenter.verificationsUnavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
    expect(model.verifications.refetch).toHaveBeenCalledOnce();
  } finally {
    model.profiles.data = [];
    model.verifications.data = [];
    model.verifications.isError = false;
  }
});
