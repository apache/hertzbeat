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

import { App } from 'antd';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelProfile } from '../model/model-contract';
import { ModelProfileList } from './model-profile-list';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { endpoint?: string }) => (options?.endpoint ? `${key}:${options.endpoint}` : key),
    i18n: { language: 'en-US' }
  })
}));
afterEach(cleanup);

const profile: ModelProfile = {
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
};

describe('model connection verification action', () => {
  it('does not call the endpoint until the operator confirms the exact revision', () => {
    const test = vi.fn().mockResolvedValue(undefined);
    render(
      <App>
        <ModelProfileList
          profiles={{ data: [profile], isPending: false }}
          busy={false}
          createAction={{ label: 'modelCenter.create', run: vi.fn() }}
          edit={vi.fn()}
          reload={vi.fn()}
          read={{ data: [], isPending: false, isError: false }}
          testing={undefined}
          test={test}
          testError={undefined}
        />
      </App>
    );
    fireEvent.click(screen.getByRole('button', { name: 'modelCenter.test' }));
    expect(test).not.toHaveBeenCalled();
    expect(screen.getByText('Fixture profile · v1')).toBeInTheDocument();
    expect(screen.getByText('modelCenter.testConfirm:https://model.example/v1')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'modelCenter.test' }).at(-1)!);
    expect(test).toHaveBeenCalledWith('profile@1');
  });

  it('does not expose connection tests for revoked profiles', () => {
    render(
      <App>
        <ModelProfileList
          profiles={{ data: [{ ...profile, credentialRevoked: true }], isPending: false }}
          busy={false}
          createAction={{ label: 'modelCenter.create', run: vi.fn() }}
          edit={vi.fn()}
          reload={vi.fn()}
          read={{ data: [], isPending: false, isError: false }}
          testing={undefined}
          test={vi.fn()}
          testError={undefined}
        />
      </App>
    );
    expect(screen.getByText('modelCenter.revoked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'modelCenter.test' })).toBeDisabled();
  });

  it('does not offer a generic probe for an identity-bound provider', () => {
    render(
      <App>
        <ModelProfileList
          profiles={{ data: [{ ...profile, providerType: 'bedrock-iam' }], isPending: false }}
          busy={false}
          createAction={{ label: 'modelCenter.create', run: vi.fn() }}
          edit={vi.fn()}
          reload={vi.fn()}
          read={{ data: [], isPending: false, isError: false }}
          testing={undefined}
          test={vi.fn()}
          testError={undefined}
        />
      </App>
    );
    expect(screen.queryByRole('button', { name: 'modelCenter.test' })).toBeNull();
    expect(screen.getByText('modelCenter.testUnavailable')).toBeInTheDocument();
  });
});
