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

import { apiMessageDelete, apiMessageGet, apiMessagePut } from '@/core/http/api-message';

import {
  CollectorContractError,
  clearCollectorInstrumentationIntake,
  loadCollectorManagementPage,
  loadCollectorMutationProofPage,
  loadCollectorRuntimeReport,
  mutateCollectors,
  saveCollectorInstrumentationIntake
} from './collector-management-api';

vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  apiMessageDelete: vi.fn(),
  apiMessageGet: vi.fn(),
  apiMessagePut: vi.fn()
}));

const get = vi.mocked(apiMessageGet);
const put = vi.mocked(apiMessagePut);
const remove = vi.mocked(apiMessageDelete);

describe('Collector management API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('loads the requested backend page and projects the exact safe summary fields', async () => {
    const signal = new AbortController().signal;
    get.mockResolvedValue(page([summary('edge west')]));

    await expect(loadCollectorManagementPage({ name: ' edge ', pageIndex: 2, pageSize: 15 }, signal)).resolves.toEqual({
      content: [
        expect.objectContaining({
          name: 'edge west',
          online: true,
          immutable: false,
          pinMonitorNum: 2,
          dispatchMonitorNum: 3,
          instrumentationIntake: expect.objectContaining({ status: 'unavailable' })
        })
      ],
      number: 2,
      size: 15,
      totalElements: 31,
      totalPages: 3
    });
    expect(get).toHaveBeenCalledWith('/api/collector?pageIndex=2&pageSize=15&name=edge', { signal });
  });

  it('rejects missing mandatory intake and unexpected secret-bearing Collector fields', async () => {
    const withoutIntake = summary('edge') as Record<string, unknown>;
    delete withoutIntake.instrumentationIntake;
    get.mockResolvedValueOnce(page([withoutIntake]));
    await expect(loadCollectorManagementPage({ name: '', pageIndex: 0, pageSize: 8 })).rejects.toBeInstanceOf(
      CollectorContractError
    );

    get.mockResolvedValueOnce(
      page([{ ...summary('edge'), collector: { ...summary('edge').collector, token: 'must-not-enter-ui' } }])
    );
    await expect(loadCollectorManagementPage({ name: '', pageIndex: 0, pageSize: 8 })).rejects.toBeInstanceOf(
      CollectorContractError
    );
  });

  it.each([
    { schemaVersion: 3, otlpGateway: { state: 'DISABLED', supportedTransports: [] } },
    { schemaVersion: 3, otlpGateway: { state: 'UNAVAILABLE', supportedTransports: [] } },
    { schemaVersion: 3, otlpGateway: { state: 'AVAILABLE', supportedTransports: ['HTTP_PROTOBUF'] } },
    { schemaVersion: 3, otlpGateway: { state: 'AVAILABLE', supportedTransports: ['GRPC'] } },
    { schemaVersion: 3, otlpGateway: { state: 'AVAILABLE', supportedTransports: ['HTTP_PROTOBUF', 'GRPC'] } }
  ])('loads schema $schemaVersion heartbeats with $otlpGateway.state alongside Java collectors %#', async heartbeat => {
    get.mockResolvedValueOnce(
      page([
        summary('embedded'),
        {
          ...summary('edge'),
          runtimeStatus: { ...runtimeStatus(1, 1), ...heartbeat, changedAt: '2026-12-15T16:21:35.663526525Z' },
          runtimeStatusReportedAt: '2026-12-15T16:21:41.177353990Z'
        }
      ])
    );

    const { content } = await loadCollectorManagementPage({ name: '', pageIndex: 2, pageSize: 15 });
    expect(content).toHaveLength(2);
    expect(content[0]?.runtimeReport).toBeNull();
    expect(content[1]?.runtimeReport).toMatchObject({
      enabled: true,
      schemaVersion: heartbeat.schemaVersion,
      state: 'RUNNING',
      activeRevision: 1
    });
    expect(content[1]?.runtimeReport).not.toHaveProperty('otlpGateway');
    expect(content[1]?.runtimeReport).not.toHaveProperty('pid');
  });

  it.each([
    { schemaVersion: 1, otlpGateway: undefined },
    { schemaVersion: 2, otlpGateway: undefined },
    { schemaVersion: 2, otlpGateway: { state: 'NOT_REPORTED', supportedTransports: [] } },
    { schemaVersion: 3, otlpGateway: undefined },
    { schemaVersion: 3, otlpGateway: { state: 'NOT_REPORTED', supportedTransports: [] } },
    { schemaVersion: 3, pid: 0 },
    { schemaVersion: 3, otlpGateway: { state: 'DISABLED' } },
    { schemaVersion: 3, otlpGateway: { state: 'DISABLED', supportedTransports: null } },
    { schemaVersion: 3, otlpGateway: { state: 'AVAILABLE', supportedTransports: [null] } },
    { schemaVersion: 3, otlpGateway: { state: 'UNAVAILABLE', supportedTransports: ['HTTP_PROTOBUF'] } },
    { schemaVersion: 3, otlpGateway: { state: 'AVAILABLE', supportedTransports: [] } },
    { schemaVersion: 3, otlpGateway: { state: 'DISABLED', supportedTransports: ['GRPC'] } },
    { schemaVersion: 3, otlpGateway: { state: 'AVAILABLE', supportedTransports: ['GRPC', 'GRPC'] } },
    { schemaVersion: 3, otlpGateway: { state: 'AVAILABLE', supportedTransports: ['OTHER'] } },
    { schemaVersion: 3, otlpGateway: { state: 'DISABLED', supportedTransports: [], extra: true } },
    { schemaVersion: 4, otlpGateway: { state: 'DISABLED', supportedTransports: [] } }
  ])('rejects malformed or unsupported gateway report %#', async heartbeat => {
    get.mockResolvedValueOnce(
      page([
        {
          ...summary('edge'),
          runtimeStatus: { ...runtimeStatus(1, 1), ...heartbeat },
          runtimeStatusReportedAt: '2026-12-15T16:21:41Z'
        }
      ])
    );
    await expect(loadCollectorManagementPage({ name: '', pageIndex: 2, pageSize: 15 })).rejects.toBeInstanceOf(
      CollectorContractError
    );
  });

  it('projects only safe runtime convergence evidence without retaining diagnostics', async () => {
    get.mockResolvedValue(
      page([
        {
          ...summary('edge'),
          runtimeStatus: {
            schemaVersion: 3,
            enabled: true,
            state: 'RUNNING',
            desiredRevision: 8,
            activeRevision: 7,
            pid: 4242,
            intakeCredentialState: 'CONFIGURED',
            restartCount: 1,
            changedAt: '2026-07-22T10:01:00Z',
            lastError: 'authorization=must-not-enter-query-data',
            failureCode: 'CONFIGURATION_ERROR',
            otlpGateway: { state: 'DISABLED', supportedTransports: [] },
            telemetry: { privateDiagnostic: 'must-not-enter-query-data' },
            sources: []
          },
          runtimeStatusReportedAt: '2026-07-22T10:01:05Z'
        }
      ])
    );

    const result = await loadCollectorManagementPage({ name: '', pageIndex: 2, pageSize: 15 });

    expect(result.content[0]).not.toHaveProperty('runtimeStatus');
    expect(result.content[0]).toMatchObject({
      runtimeReport: {
        schemaVersion: 3,
        enabled: true,
        state: 'RUNNING',
        desiredRevision: 8,
        activeRevision: 7,
        failureCode: 'CONFIGURATION_ERROR',
        rejectedRevisions: [],
        sources: [],
        reportedAt: '2026-07-22T10:01:05Z'
      }
    });
    expect(JSON.stringify(result)).not.toContain('must-not-enter-query-data');
  });

  it('finds the exact Collector runtime report across filtered backend pages', async () => {
    get
      .mockResolvedValueOnce({
        content: Array.from({ length: 25 }, (_, index) => summary(`edge-canary-${index}`)),
        totalElements: 26,
        totalPages: 2,
        number: 0,
        size: 25
      })
      .mockResolvedValueOnce({
        content: [
          {
            ...summary('edge'),
            runtimeStatus: runtimeStatus(8, 8),
            runtimeStatusReportedAt: '2026-07-22T10:01:05Z'
          }
        ],
        totalElements: 26,
        totalPages: 2,
        number: 1,
        size: 25
      });

    await expect(loadCollectorRuntimeReport(' edge ')).resolves.toMatchObject({
      desiredRevision: 8,
      activeRevision: 8
    });
    expect(get).toHaveBeenNthCalledWith(1, '/api/collector?pageIndex=0&pageSize=25&name=edge', undefined);
    expect(get).toHaveBeenNthCalledWith(2, '/api/collector?pageIndex=1&pageSize=25&name=edge', undefined);
  });

  it('accepts an out-of-range empty Spring page only for authoritative mutation proof', async () => {
    const response = { content: [], totalElements: 16, totalPages: 2, number: 2, size: 8 };
    get.mockResolvedValue(response);

    await expect(loadCollectorManagementPage({ name: '', pageIndex: 2, pageSize: 8 })).rejects.toBeInstanceOf(
      CollectorContractError
    );
    await expect(loadCollectorMutationProofPage({ name: '', pageIndex: 2, pageSize: 8 })).resolves.toEqual(response);
  });

  it('uses repeated encoded collectors parameters for online, offline, and delete', async () => {
    put.mockResolvedValue(undefined);
    remove.mockResolvedValue(undefined);
    const signal = new AbortController().signal;

    await mutateCollectors('online', [' edge/a ', 'west'], signal);
    await mutateCollectors('offline', ['edge/a'], signal);
    await mutateCollectors('delete', ['edge/a', 'west'], signal);

    expect(put).toHaveBeenNthCalledWith(1, '/api/collector/online?collectors=edge%2Fa&collectors=west', null, {
      signal
    });
    expect(put).toHaveBeenNthCalledWith(2, '/api/collector/offline?collectors=edge%2Fa', null, { signal });
    expect(remove).toHaveBeenCalledWith('/api/collector?collectors=edge%2Fa&collectors=west', { signal });
  });

  it('starts no mutation transport when the supplied signal is already aborted', () => {
    const abort = new AbortController();
    abort.abort();

    expect(() => mutateCollectors('offline', ['edge'], abort.signal)).toThrow(
      expect.objectContaining({ name: 'AbortError' })
    );
    expect(put).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('saves and clears the exact safe intake advertisement at the encoded Collector path', async () => {
    const available = intakeAvailable('edge/west');
    const unavailable = intakeUnavailable('edge/west');
    put.mockResolvedValueOnce(available);
    remove.mockResolvedValueOnce(unavailable);
    const request = {
      schemaVersion: 1 as const,
      gateway: 'collector' as const,
      capabilities: ['otlp_grpc'] as const,
      otlpHttpEndpoint: null,
      otlpGrpcEndpoint: 'https://telemetry.example.test:4317'
    };

    await expect(saveCollectorInstrumentationIntake(' edge/west ', request)).resolves.toEqual({
      status: 'available',
      schemaVersion: 1,
      collectorId: 'edge/west',
      gateway: 'collector',
      capabilities: ['otlp_grpc'],
      otlpHttpEndpoint: null,
      otlpGrpcEndpoint: 'https://telemetry.example.test:4317',
      authorizationHeader: 'Authorization'
    });
    await expect(clearCollectorInstrumentationIntake('edge/west')).resolves.toEqual({
      status: 'unavailable',
      errorCode: 'intake_not_advertised'
    });

    expect(put).toHaveBeenCalledWith('/api/collector/edge%2Fwest/instrumentation-intake', request);
    expect(remove).toHaveBeenCalledWith('/api/collector/edge%2Fwest/instrumentation-intake');
  });

  it('refuses Server endpoints in the Collector editor and in the Collector list', async () => {
    await expect(
      saveCollectorInstrumentationIntake('edge', {
        schemaVersion: 1,
        gateway: 'server',
        capabilities: ['otlp_grpc'],
        otlpHttpEndpoint: null,
        otlpGrpcEndpoint: 'https://telemetry.example.test:4317'
      })
    ).rejects.toBeInstanceOf(CollectorContractError);
    expect(put).not.toHaveBeenCalled();

    get.mockResolvedValueOnce(
      page([{ ...summary('edge'), instrumentationIntake: { ...intakeAvailable('edge'), gateway: 'server' } }])
    );
    await expect(loadCollectorManagementPage({ name: '', pageIndex: 2, pageSize: 15 })).rejects.toBeInstanceOf(
      CollectorContractError
    );
  });

  it('rejects unsafe intake requests and mismatched response identities without publishing raw values', async () => {
    const unsafe = {
      schemaVersion: 1,
      gateway: 'collector',
      capabilities: ['otlp_grpc'],
      otlpHttpEndpoint: null,
      otlpGrpcEndpoint: 'https://telemetry.example.test:4317?token=must-not-enter-request'
    };
    await expect(saveCollectorInstrumentationIntake('edge', unsafe)).rejects.toBeInstanceOf(CollectorContractError);
    expect(put).not.toHaveBeenCalled();

    put.mockResolvedValue(intakeAvailable('other'));
    await expect(
      saveCollectorInstrumentationIntake('edge', {
        schemaVersion: 1,
        gateway: 'collector',
        capabilities: ['otlp_grpc'],
        otlpHttpEndpoint: null,
        otlpGrpcEndpoint: 'https://telemetry.example.test:4317'
      })
    ).rejects.toBeInstanceOf(CollectorContractError);
  });

  it.each([[[]], [['']], [['main-default-collector']], [['edge', 'edge']]])(
    'rejects unsafe or immutable mutation target set %j before transport',
    collectors => {
      expect(() => mutateCollectors('delete', collectors)).toThrow(CollectorContractError);
      expect(put).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    }
  );
});

function page(content: unknown[]) {
  return { content, totalElements: 30 + content.length, totalPages: 3, number: 2, size: 15 };
}

function summary(name: string) {
  return {
    collector: {
      id: 7,
      name,
      ip: '10.0.0.7',
      version: '2.0.0',
      status: 0,
      mode: 'public',
      creator: 'system',
      modifier: 'system',
      gmtCreate: '2026-07-20T09:00:00',
      gmtUpdate: '2026-07-22T10:00:00'
    },
    pinMonitorNum: 2,
    dispatchMonitorNum: 3,
    runtimeStatus: null,
    runtimeStatusReportedAt: null,
    instrumentationIntake: {
      schemaVersion: 1,
      collectorId: name,
      state: 'unavailable',
      gateway: null,
      capabilities: [],
      otlpHttpEndpoint: null,
      otlpGrpcEndpoint: null,
      authorizationHeader: null,
      errorCode: 'intake_not_advertised'
    }
  };
}

function runtimeStatus(desiredRevision: number, activeRevision: number) {
  return {
    schemaVersion: 3,
    enabled: true,
    state: 'RUNNING',
    desiredRevision,
    activeRevision,
    pid: 4242,
    intakeCredentialState: 'CONFIGURED',
    restartCount: 1,
    changedAt: '2026-07-22T10:01:00Z',
    lastError: '',
    failureCode: 'NONE',
    otlpGateway: { state: 'DISABLED', supportedTransports: [] },
    telemetry: {},
    sources: []
  };
}

function intakeAvailable(collectorId: string) {
  return {
    schemaVersion: 1,
    collectorId,
    state: 'available',
    gateway: 'collector',
    capabilities: ['otlp_grpc'],
    otlpHttpEndpoint: null,
    otlpGrpcEndpoint: 'https://telemetry.example.test:4317',
    authorizationHeader: 'Authorization',
    errorCode: null
  };
}

function intakeUnavailable(collectorId: string) {
  return {
    schemaVersion: 1,
    collectorId,
    state: 'unavailable',
    gateway: null,
    capabilities: [],
    otlpHttpEndpoint: null,
    otlpGrpcEndpoint: null,
    authorizationHeader: null,
    errorCode: 'intake_not_advertised'
  };
}
