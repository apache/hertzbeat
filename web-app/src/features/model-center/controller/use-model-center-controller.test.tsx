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
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { expect, it, vi } from 'vitest';
import { loadModelProfiles, publishModelProfile } from '../api/model-api';
import { useModelCenterController } from './use-model-center-controller';
import type { ModelProfile } from '../model/model-contract';

vi.mock('../api/model-api', () => ({
  loadModelProfiles: vi.fn(),
  publishModelProfile: vi.fn(),
  loadVisualFamilies: vi.fn().mockResolvedValue([])
}));
vi.mock('@/features/ai-workspace', () => ({ useAgentProviderController: () => ({ phase: 'ready' }) }));

it('retains a stale revision until the latest read succeeds and pins the retry to that version', async () => {
  const first: ModelProfile = {
    revisionId: 'profile@1',
    profileId: 'profile',
    version: 1,
    name: 'Initial',
    providerUid: 'provider',
    providerType: 'openai-compatible',
    model: 'demo',
    baseUrl: 'https://model.example',
    capability: 'LANGUAGE',
    credentialConfigured: true,
    credentialRevoked: false,
    verificationStatus: 'UNVERIFIED',
    createdAt: 1
  };
  const latest = { ...first, revisionId: 'profile@2', version: 2, name: 'Updated' };
  const write = { name: 'Operator edit', capability: 'LANGUAGE' as const, providerUid: 'provider' };
  vi.mocked(loadModelProfiles)
    .mockResolvedValueOnce([first])
    .mockRejectedValueOnce(new Error('temporary'))
    .mockResolvedValue([latest]);
  vi.mocked(publishModelProfile)
    .mockRejectedValueOnce(new Error('MODEL_PROFILE_VERSION_CONFLICT'))
    .mockResolvedValueOnce(latest);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(useModelCenterController, { wrapper });
  try {
    await waitFor(() => expect(result.current.profiles.data).toEqual([first]));
    act(() => result.current.edit(first));
    await act(() => result.current.publish(write));
    expect(result.current.errorCode).toBe('MODEL_PROFILE_VERSION_CONFLICT');
    await act(() => result.current.reloadEditor());
    expect(result.current.editor).toEqual(first);
    expect(result.current.needsLatest).toBe(true);
    await act(() => result.current.publish(write));
    expect(publishModelProfile).toHaveBeenCalledTimes(1);
    await act(() => result.current.reloadEditor());
    expect(result.current.editor).toEqual(latest);
    await act(() => result.current.publish(write));
    expect(publishModelProfile).toHaveBeenLastCalledWith(
      { ...write, modelFamily: null, expectedVersion: 2 },
      'profile'
    );
  } finally {
    unmount();
    client.clear();
  }
});
