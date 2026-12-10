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

import { describe, expect, it, vi } from 'vitest';
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import { loadModelVerifications, parseProfiles, testModelProfile } from './api/model-api';

vi.mock('@/core/http/api-message', () => ({
  apiMessageGet: vi.fn(),
  apiMessagePostWithErrorEnvelope: vi.fn()
}));

describe('public model profiles', () => {
  it('rejects any credential-bearing response', () => {
    expect(() => parseProfiles([{ apiKey: 'synthetic' }])).toThrow();
  });
  it('keeps immutable revision and capability distinct from the provider model ID', () => {
    expect(
      parseProfiles([
        {
          revisionId: 'profile@2',
          profileId: 'profile',
          version: 2,
          name: 'Visual',
          providerUid: 'provider',
          providerType: 'openai-compatible',
          baseUrl: 'https://model.example/v2',
          model: 'provider-alias',
          capability: 'VISION',
          modelFamily: 'qwen3.6',
          credentialConfigured: true,
          credentialRevoked: false,
          verificationStatus: 'UNVERIFIED',
          createdAt: 1
        }
      ])[0]!.modelFamily
    ).toBe('qwen3.6');
  });
});

describe('model verification receipts', () => {
  const receipt = {
    revisionId: 'profile@2',
    status: 'OK',
    elapsedMs: 17,
    checkedAt: 1765456800000
  };

  it('loads only the safe receipt fields from the verification history', async () => {
    vi.mocked(apiMessageGet).mockResolvedValue([receipt]);
    await expect(loadModelVerifications()).resolves.toEqual([receipt]);
    expect(apiMessageGet).toHaveBeenCalledWith('/api/models/verifications');

    vi.mocked(apiMessageGet).mockResolvedValue([{ ...receipt, credential: 'synthetic-private-fixture' }]);
    await expect(loadModelVerifications()).rejects.toThrow();
  });

  it('checks the exact encoded revision through an explicit action', async () => {
    const encodedReceipt = { ...receipt, revisionId: 'profile @2' };
    vi.mocked(apiMessagePostWithErrorEnvelope).mockResolvedValue(encodedReceipt);
    await expect(testModelProfile('profile @2')).resolves.toEqual(encodedReceipt);
    expect(apiMessagePostWithErrorEnvelope).toHaveBeenCalledWith('/api/models/verifications/profile%20%402', {});
    vi.mocked(apiMessagePostWithErrorEnvelope).mockResolvedValue(receipt);
    await expect(testModelProfile('profile @2')).rejects.toThrow('MODEL_TEST_RECEIPT_REVISION_MISMATCH');
  });
});
