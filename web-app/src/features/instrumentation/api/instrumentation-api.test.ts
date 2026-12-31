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

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('@/core/http/http-client', () => ({ apiFetch }));

import {
  detectInstrumentationSignals,
  InstrumentationContractError,
  loadInstrumentationCatalog,
  loadIntakeProfiles,
  renderInstrumentationGuide
} from './instrumentation-api';

describe('instrumentation API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses only the frozen public read endpoints', async () => {
    apiFetch
      .mockResolvedValueOnce(
        response({
          schemaVersion: 2,
          groups: [{ id: 'quick_start', labelKey: 'instrumentation.v2.directory.group.quick_start' }],
          sources: [
            {
              id: 'quick_start',
              labelKey: 'instrumentation.v2.directory.source.quick_start',
              descriptionKey: 'instrumentation.v2.directory.source.quick_start_description',
              iconKey: 'quick-start',
              groupIds: ['quick_start'],
              support: 'supported',
              sourceKind: 'quick_start',
              recipeIds: ['opentelemetry_telemetrygen'],
              signals: { metrics: 'supported', logs: 'supported', traces: 'supported' }
            }
          ],
          recipes: [
            {
              id: 'opentelemetry_telemetrygen',
              kind: 'quick_start',
              labelKey: 'instrumentation.v2.recipe.telemetrygen',
              preview: false,
              environments: ['docker'],
              platforms: ['linux_amd64'],
              signals: { metrics: 'supported', logs: 'supported', traces: 'supported' },
              components: [],
              blocksPreview: ['command']
            }
          ]
        })
      )
      .mockResolvedValueOnce(response({ schemaVersion: 2, status: 'unconfigured', profiles: [] }));
    await loadInstrumentationCatalog();
    await loadIntakeProfiles();
    expect(apiFetch.mock.calls.map(call => String(call[0]))).toEqual([
      '/api/instrumentation/catalog',
      '/api/instrumentation/intake-profiles'
    ]);
  });

  it('allowlists render fields so a memory-only token cannot enter transport', async () => {
    const request = {
      schemaVersion: 2,
      sourceKind: 'quick_start',
      recipeId: 'opentelemetry_telemetrygen',
      environment: 'docker',
      platform: 'linux_amd64',
      intakeProfileId: 'server-default',
      service: {
        name: 'checkout',
        namespace: 'shop',
        environment: 'prod',
        serviceInstanceId: 'checkout-1',
        endpoint: '/checkout/{id}'
      }
    } as const;
    apiFetch.mockResolvedValueOnce(response(renderFixture()));
    await renderInstrumentationGuide({
      ...request,
      token: 'must-never-leave-memory',
      setup: { launch: { mode: 'compose', target: 'shop', token: 'must-never-leave-memory' } },
      otlpHttpEndpoint: 'http://guessed.invalid:4318'
    } as never);
    const [path, init] = apiFetch.mock.calls[0]!;
    expect(path).toBe('/api/instrumentation/render');
    expect(String(init.body)).not.toContain('must-never-leave-memory');
    expect(JSON.parse(String(init.body))).toEqual({
      ...request,
      setup: { launch: { mode: 'compose', target: 'shop' } }
    });

    apiFetch.mockResolvedValueOnce(response(detectionFixture()));
    await detectInstrumentationSignals({
      ...request,
      setup: { launch: { mode: 'compose', target: 'shop' } },
      startedAt: 1_000
    } as never);
    expect(apiFetch.mock.calls[1]?.[0]).toBe('/api/instrumentation/detect');
    expect(JSON.parse(String(apiFetch.mock.calls[1]?.[1]?.body))).toEqual({ ...request, startedAt: 1_000 });
  });

  it('sends the Django settings module to the guide renderer', async () => {
    const recipe = { sourceKind: 'application', recipeId: 'python_django_zero_code' } as const;
    const fixture = { ...renderFixture(), ...recipe };
    const setup = { entrypoint: 'manage.py', djangoSettingsModule: 'shop.settings' };
    apiFetch.mockResolvedValueOnce(response(fixture));
    await renderInstrumentationGuide({
      schemaVersion: 2,
      ...recipe,
      intakeProfileId: 'server-default',
      service: fixture.service,
      setup
    });
    expect(JSON.parse(String(apiFetch.mock.calls[0]?.[1]?.body)).setup).toEqual(setup);
  });

  it('accepts a canonical response after optional service fields are cleared', async () => {
    const request = {
      schemaVersion: 2,
      sourceKind: 'quick_start',
      recipeId: 'opentelemetry_telemetrygen',
      intakeProfileId: 'server-default',
      service: {
        name: 'checkout',
        namespace: 'shop',
        environment: 'prod',
        serviceInstanceId: ' checkout-7d9 ',
        endpoint: ' '
      }
    } as const;
    apiFetch.mockResolvedValueOnce(
      response({
        ...renderFixture(),
        service: {
          name: 'checkout',
          namespace: 'shop',
          environment: 'prod',
          serviceInstanceId: 'checkout-7d9'
        }
      })
    );

    await expect(renderInstrumentationGuide(request)).resolves.toMatchObject({
      service: {
        name: 'checkout',
        namespace: 'shop',
        environment: 'prod',
        serviceInstanceId: 'checkout-7d9'
      }
    });
    expect(JSON.parse(String(apiFetch.mock.calls[0]?.[1]?.body)).service).toEqual({
      name: 'checkout',
      namespace: 'shop',
      environment: 'prod',
      serviceInstanceId: 'checkout-7d9'
    });
  });

  it('rejects mismatched response context with a stable non-sensitive contract error', async () => {
    apiFetch.mockResolvedValueOnce(response({ ...renderFixture(), recipeId: 'other-recipe' }));
    const promise = renderInstrumentationGuide({
      schemaVersion: 2,
      sourceKind: 'quick_start',
      recipeId: 'opentelemetry_telemetrygen',
      intakeProfileId: 'server-default',
      service: { name: 'checkout', namespace: 'shop', environment: 'prod' }
    });
    await expect(promise).rejects.toBeInstanceOf(InstrumentationContractError);
    await expect(promise).rejects.not.toHaveProperty('cause');
  });

  it('opens with scope alone and accepts only the server start on this check and its retries', async () => {
    const first = detectionFixture(1_000);
    const scope = {
      schemaVersion: 2,
      sourceKind: 'quick_start',
      recipeId: 'opentelemetry_telemetrygen',
      environment: 'docker',
      platform: 'linux_amd64',
      intakeProfileId: 'server-default',
      service: first.context.service
    } as const;
    const request = { ...scope, setup: { transport: 'grpc' }, token: 'must-never-leave-memory' };
    apiFetch.mockResolvedValueOnce(response(first));
    const opened = await detectInstrumentationSignals(request);
    expect(JSON.parse(String(apiFetch.mock.calls[0]?.[1]?.body))).toEqual(scope);
    expect(opened.context.startedAt).toBe(opened.detectedAt);

    apiFetch.mockResolvedValueOnce(response(detectionFixture()));
    await expect(detectInstrumentationSignals(scope)).rejects.toBeInstanceOf(InstrumentationContractError);
    apiFetch.mockResolvedValueOnce(response(first));
    await expect(
      detectInstrumentationSignals({ ...scope, service: { ...scope.service, name: 'other' } })
    ).rejects.toBeInstanceOf(InstrumentationContractError);
    apiFetch.mockResolvedValueOnce(response(detectionFixture()));
    await expect(
      detectInstrumentationSignals({ ...scope, startedAt: opened.context.startedAt + 1 })
    ).rejects.toBeInstanceOf(InstrumentationContractError);
    apiFetch.mockResolvedValueOnce(
      response({
        ...first,
        context: { ...first.context, windowEndAt: 121_001 },
        polling: { ...first.polling, deadlineAt: 121_001 }
      })
    );
    await expect(detectInstrumentationSignals(scope)).rejects.toBeInstanceOf(InstrumentationContractError);
  });

  it('rejects a detection echo that changes any frozen selection field', async () => {
    const request = {
      schemaVersion: 2,
      sourceKind: 'quick_start',
      recipeId: 'opentelemetry_telemetrygen',
      environment: 'docker',
      platform: 'linux_amd64',
      intakeProfileId: 'server-default',
      service: {
        name: 'checkout',
        namespace: 'shop',
        environment: 'prod',
        serviceInstanceId: 'checkout-1',
        endpoint: '/checkout/{id}'
      },
      startedAt: 1_000
    } as const;
    apiFetch.mockResolvedValueOnce(
      response({
        ...detectionFixture(),
        context: { ...detectionFixture().context, environment: 'kubernetes' }
      })
    );
    await expect(detectInstrumentationSignals(request)).rejects.toBeInstanceOf(InstrumentationContractError);
  });
});

function response(data: unknown) {
  return new Response(JSON.stringify({ code: 0, msg: null, data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

function detectionFixture(detectedAt = 2_000) {
  const context = {
    serviceName: 'checkout',
    serviceNamespace: 'shop',
    environment: 'prod',
    intakeProfileId: 'server-default',
    serviceInstanceId: 'checkout-1',
    endpoint: '/checkout/{id}',
    startedAt: 1_000,
    detectedAt
  };
  const received = detectedAt > context.startedAt;
  return {
    schemaVersion: 2,
    detectedAt,
    context: {
      sourceKind: 'quick_start',
      recipeId: 'opentelemetry_telemetrygen',
      environment: 'docker',
      platform: 'linux_amd64',
      service: {
        name: 'checkout',
        namespace: 'shop',
        environment: 'prod',
        serviceInstanceId: 'checkout-1',
        endpoint: '/checkout/{id}'
      },
      intakeProfileId: 'server-default',
      startedAt: 1_000,
      windowEndAt: 121_000
    },
    signals: {
      metrics: received
        ? { status: 'received', lastReceivedAt: 1_900 }
        : { status: 'waiting', errorCode: 'signal_not_received' },
      logs: { status: 'waiting', errorCode: 'signal_not_received' },
      traces: { status: 'unsupported', errorCode: 'signal_not_supported' }
    },
    polling: { decision: 'continue_polling', pollAfterMs: 3_000, deadlineAt: 121_000 },
    queryJumpContext: context,
    queryJumps: [
      { signal: 'metrics', enabled: received, context },
      { signal: 'logs', enabled: false, context },
      { signal: 'traces', enabled: false, context }
    ]
  };
}

function renderFixture() {
  return {
    schemaVersion: 2,
    sourceKind: 'quick_start',
    recipeId: 'opentelemetry_telemetrygen',
    intakeProfile: {
      id: 'server-default',
      kind: 'server',
      availability: 'available',
      gateway: 'server',
      supportedTransports: ['http_protobuf'],
      endpoints: { http_protobuf: { url: 'https://example.test/otlp', security: 'tls' } },
      authentication: 'bearer_token',
      authorizationHeader: 'Authorization'
    },
    service: {
      name: 'checkout',
      namespace: 'shop',
      environment: 'prod',
      serviceInstanceId: 'checkout-1',
      endpoint: '/checkout/{id}'
    },
    signals: { metrics: 'supported', logs: 'supported', traces: 'supported' },
    components: [],
    secretPlaceholders: {
      authorizationToken: { marker: '${HERTZBEAT_TOKEN}', kind: 'authorization_token' }
    },
    blocks: [
      {
        id: 'send',
        type: 'command',
        titleKey: 'instrumentation.v2.block.send_metrics',
        executionLocationKey: 'instrumentation.location.application_host',
        language: 'shell',
        content: 'token=${HERTZBEAT_TOKEN}',
        placeholders: ['authorizationToken']
      }
    ]
  };
}
