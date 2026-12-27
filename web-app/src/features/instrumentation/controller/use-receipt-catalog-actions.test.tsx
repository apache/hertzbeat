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
import { renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sessionState = vi.hoisted(() => ({
  session: { workspaceId: 'workspace-a', roles: ['ADMIN'] as string[] }
}));
const entities = vi.hoisted(() => ({
  captured: undefined as { canWrite: boolean } | undefined,
  registration: { open: vi.fn() }
}));
const services = vi.hoisted(() => ({ loadServiceObservation: vi.fn() }));

vi.mock('@/core/auth/session-context', () => ({ useSession: () => sessionState }));
vi.mock('@/features/entity/queries', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/entity/queries')>()),
  useEntityRegistration: (options: { canWrite: boolean }) => {
    entities.captured = options;
    return options.canWrite ? entities.registration : undefined;
  }
}));
vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  apiMessageGet: services.loadServiceObservation
}));

import type { DetectionResponse } from '../model/instrumentation-v2-contract';
import { useReceiptCatalogActions } from './use-receipt-catalog-actions';

const start = 1_700_000_000_000;
const detection: DetectionResponse = {
  schemaVersion: 2,
  detectedAt: start + 120_000,
  context: {
    sourceKind: 'application',
    recipeId: 'java_spring_boot_zero_code',
    service: { name: 'checkout', namespace: 'commerce', environment: 'production' },
    intakeProfileId: 'server-default',
    startedAt: start,
    windowEndAt: start + 120_000
  },
  signals: {
    metrics: { status: 'received', lastReceivedAt: start + 60_000 },
    logs: { status: 'waiting' },
    traces: { status: 'unsupported' }
  },
  polling: { decision: 'manual_retry', deadlineAt: start + 120_000 },
  queryJumpContext: {
    serviceName: 'checkout',
    intakeProfileId: 'server-default',
    startedAt: start,
    detectedAt: start + 60_000
  },
  queryJumps: []
};

const row = {
  summary: null,
  state: 'empty',
  signals: ['metrics'],
  identity: {
    workspaceId: 'workspace-a',
    entityType: 'service',
    entityId: null,
    serviceName: 'checkout',
    serviceNamespace: 'commerce',
    deploymentEnvironment: 'production'
  },
  entity: null,
  registrationConflict: false,
  registrationDetached: false
};
function page(observation: unknown) {
  return {
    state: 'ready',
    candidateLimit: null,
    totalElements: 1,
    pageIndex: 0,
    pageSize: 10,
    sort: 'errorCount',
    order: 'desc',
    window: { start, end: start + 120_000 },
    population: 'observed_server_spans',
    source: 'greptime_native_otlp',
    resolutionSeconds: 0,
    content: [observation]
  };
}

describe('receipt catalog actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    entities.captured = undefined;
    sessionState.session = { workspaceId: 'workspace-a', roles: ['ADMIN'] };
    services.loadServiceObservation.mockResolvedValue(page(row));
  });

  it.each(['registrationDetached', 'registrationConflict'])('does not restore registration for %s', async flag => {
    services.loadServiceObservation.mockResolvedValue(page({ ...row, [flag]: true }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useReceiptCatalogActions(detection), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      )
    });

    await waitFor(() => expect(result.current?.review).toBe(true));
    expect(entities.captured?.canWrite).toBe(false);
    expect(result.current?.registration).toBeUndefined();
  });

  it('drops the previous workspace registration while loading a new workspace and honors read-only roles', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, rerender } = renderHook(() => useReceiptCatalogActions(detection), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      )
    });
    await waitFor(() => expect(result.current?.registration).toBe(entities.registration));
    sessionState.session = { workspaceId: 'workspace-b', roles: ['USER'] };
    services.loadServiceObservation.mockResolvedValueOnce(
      page({
        ...row,
        identity: { ...row.identity, workspaceId: 'workspace-b', entityId: '34' },
        entity: {
          entity: { id: 34, type: 'service', name: 'checkout', displayName: 'Checkout' },
          identityCount: 1,
          monitorCount: 0,
          relationCount: 0,
          activeAlertCount: 0
        }
      })
    );
    rerender();
    expect(result.current?.registration).toBeUndefined();
    await waitFor(() => expect(result.current?.entityId).toBe(34));
    expect(entities.captured?.canWrite).toBe(false);
    expect(services.loadServiceObservation).toHaveBeenCalledTimes(2);
  });

  it('offers registration only for a clean writable observation', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useReceiptCatalogActions(detection), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      )
    });

    await waitFor(() => expect(result.current?.registration).toBe(entities.registration));
    expect(result.current?.review).toBe(false);
    expect(entities.captured?.canWrite).toBe(true);
  });
});
