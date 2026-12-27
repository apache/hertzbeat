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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import { loadDependencyDecisions, saveDependencyDecision } from './service-dependency-api';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn(), apiMessagePut: vi.fn() }));
const scope = { serviceName: 'CarT', serviceNamespace: 'Shop', environment: 'stage' };

describe('deployment dependency decisions', () => {
  beforeEach(() => vi.resetAllMocks());

  it('reads decisions for the original deployment and preserves the inferred peer', async () => {
    const decision = {
      id: 6,
      edgeId: 'trace-call:abc',
      mode: 'retarget',
      peerName: 'valkey-cart',
      targetEntityId: 17,
      targetName: 'cache',
      revision: 1
    };
    vi.mocked(apiMessageGet).mockResolvedValue([decision]);
    expect(await loadDependencyDecisions(scope)).toEqual([decision]);
    const url = new URL(vi.mocked(apiMessageGet).mock.calls[0]![0], 'https://example.test');
    expect(Object.fromEntries(url.searchParams)).toEqual(scope);
  });

  it('restores only the reviewed decision and revision in the selected deployment', async () => {
    await saveDependencyDecision(scope, { mode: 'restore', id: 6, revision: 1 });
    expect(apiMessagePut).toHaveBeenCalledWith('/api/entities/services/dependency-decisions', {
      ...scope,
      mode: 'restore',
      id: 6,
      revision: 1
    });
  });
});
