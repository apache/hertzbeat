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

const http = vi.hoisted(() => ({ apiMessagePost: vi.fn() }));
vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  ...http
}));

import { applyRegistration, previewRegistration } from './entity-registration-api';
import { registrationRowKey, type RegistrationEntry } from '../model/entity-registration-model';

const scope = {
  start: 1_700_000_000_000,
  end: 1_700_000_360_000,
  environment: 'prod',
  serviceNamespace: 'payments',
  serviceSelection: 'logical' as const,
  search: 'checkout'
};
const entry: RegistrationEntry = {
  service: { serviceName: 'checkout', serviceNamespace: 'payments', environment: 'prod' },
  status: 'conflict',
  entityId: null,
  monitors: [{ id: 7, name: 'checkout availability' }],
  monitorConflicts: 2
};

describe('entity registration API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('preserves the reviewed row contract, including conflict and ignored evidence', async () => {
    const ignored = {
      ...entry,
      service: { serviceName: 'retired', serviceNamespace: null, environment: null },
      status: 'ignored' as const,
      monitors: [],
      monitorConflicts: 0
    };
    http.apiMessagePost.mockResolvedValue([entry, ignored]);

    await expect(previewRegistration(scope, new AbortController().signal)).resolves.toEqual([entry, ignored]);
    expect(http.apiMessagePost).toHaveBeenCalledWith('/api/entities/services/observations/register/preview', scope, {
      signal: expect.any(AbortSignal)
    });
    expect(registrationRowKey(entry.service)).toBe('["checkout","payments","prod"]');
  });

  it('submits only the frozen registration fields and validates every per-row result', async () => {
    const result = {
      service: entry.service,
      status: 'conflict' as const,
      entityId: null
    };
    http.apiMessagePost.mockResolvedValue([result]);

    await expect(applyRegistration(scope, [entry])).resolves.toEqual([result]);
    expect(http.apiMessagePost).toHaveBeenCalledWith('/api/entities/services/observations/register/apply', {
      start: scope.start,
      end: scope.end,
      selections: [
        {
          service: entry.service,
          entityId: null,
          monitorIds: [7]
        }
      ]
    });

    http.apiMessagePost.mockResolvedValue([{ ...result, status: 'unexpected' }]);
    await expect(applyRegistration(scope, [entry])).rejects.toThrow();
  });
});
