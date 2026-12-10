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

import { render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import type { ModelProfile, ModelVerificationRead } from '../model/model-contract';
import { ModelVerificationStatus } from './model-verification-status';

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
const t = ((key: string, options?: { checkedAt?: string; defaultValue?: string; elapsedMs?: number }) => {
  if (key === 'modelCenter.verificationMetadata') return `${options?.checkedAt} · ${options?.elapsedMs} ms`;
  return options?.defaultValue ?? key;
}) as TFunction;

describe('model verification receipt presentation', () => {
  it('renders a receipt and preserves an unknown status literally', () => {
    const read: ModelVerificationRead = {
      data: [{ revisionId: 'profile@1', status: 'NEW_UPSTREAM_STATE', elapsedMs: 23, checkedAt: 1765456800000 }],
      isPending: false,
      isError: false
    };
    render(<ModelVerificationStatus profile={profile} read={read} locale="en-US" t={t} />);
    expect(screen.getByText('NEW_UPSTREAM_STATE')).toBeInTheDocument();
    expect(screen.getByText(/23 ms/)).toBeInTheDocument();
  });

  it('does not turn an unavailable receipt read into unverified or failed', () => {
    render(
      <ModelVerificationStatus
        profile={profile}
        read={{ data: undefined, isPending: false, isError: true }}
        locale="en-US"
        t={t}
      />
    );
    expect(screen.getByText('modelCenter.verificationsUnavailable')).toBeInTheDocument();
    expect(screen.queryByText('modelCenter.unverified')).toBeNull();
  });

  it('shows a loading state until the first receipt read completes', () => {
    render(
      <ModelVerificationStatus
        profile={profile}
        read={{ data: undefined, isPending: true, isError: false }}
        locale="en-US"
        t={t}
      />
    );
    expect(screen.getByText('modelCenter.verificationsLoading')).toBeInTheDocument();
  });
});
