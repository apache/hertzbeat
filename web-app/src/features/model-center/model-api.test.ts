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

import { describe, expect, it } from 'vitest';
import { parseProfiles } from './api/model-api';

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
