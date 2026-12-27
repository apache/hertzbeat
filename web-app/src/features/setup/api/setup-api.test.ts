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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/core/http/http-client', () => ({ apiFetch }));

import {
  configureSetup,
  completeSetup,
  createSetupAdministrator,
  exportSetupConfiguration,
  loadSetupOperation,
  loadSetupStatus,
  saveSetupOptions,
  unlockSetup,
  validateSetupSection
} from './setup-api';

describe('setup API', () => {
  beforeEach(() => apiFetch.mockReset());

  it('loads canonical status with cookie credentials and no cache', async () => {
    apiFetch.mockResolvedValue(jsonResponse(statusFixture()));

    await expect(loadSetupStatus()).resolves.toMatchObject({ phase: 'configuration_required', access: 'local' });
    expect(apiFetch).toHaveBeenCalledWith('/api/setup/status', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store'
    });
  });

  it('accepts the captured public completed-status HTTP response without an envelope', async () => {
    // Public loopback response captured on 2026-11-02; timestamp normalized.
    const captured = {
      ...statusFixture(),
      phase: 'complete',
      administratorConfigured: true,
      telemetryStore: { kind: 'greptime', configured: true, source: 'environment', restartRequired: false },
      pendingWarnings: ['h2_non_production']
    };
    apiFetch.mockResolvedValue(jsonResponse(captured));
    await expect(loadSetupStatus()).resolves.toEqual(captured);
  });

  it('loads an encoded operation identity without caching', async () => {
    apiFetch.mockResolvedValue(jsonResponse(operationFixture()));

    await expect(loadSetupOperation('operation/a')).resolves.toMatchObject({ operationId: 'operation/a' });
    expect(apiFetch).toHaveBeenCalledWith('/api/setup/operations/operation%2Fa', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store'
    });
  });

  it('submits the unlock code once and returns only cookie-backed access evidence', async () => {
    apiFetch.mockResolvedValue(jsonResponse({ access: 'unlocked', expiresAt: '2026-08-08T06:10:00Z' }));

    await expect(unlockSetup('once-only')).resolves.toEqual({
      access: 'unlocked',
      expiresAt: '2026-08-08T06:10:00Z'
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/setup/unlock', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'once-only' })
    });
  });

  it('classifies a 410 setup_complete response for canonical convergence', async () => {
    apiFetch.mockResolvedValue(jsonResponse({ errorCode: 'setup_complete', observedAt: '2026-08-08T06:00:00Z' }, 410));

    await expect(unlockSetup('expired-view')).rejects.toMatchObject({
      name: 'SetupRequestError',
      status: 410,
      errorCode: 'setup_complete'
    });
  });

  it('validates exactly one metadata section with no mutation cache', async () => {
    apiFetch.mockResolvedValue(
      jsonResponse({ valid: true, observedAt: '2026-08-08T06:00:00Z', errorCode: null, warnings: [] })
    );
    const managementDatabase = {
      kind: 'postgresql' as const,
      jdbcUrl: 'jdbc:postgresql://db/hertzbeat',
      username: 'hertzbeat',
      password: 'request-only'
    };

    await validateSetupSection({ section: 'metadata_database', managementDatabase });

    expect(apiFetch).toHaveBeenCalledWith('/api/setup/validate', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'metadata_database', managementDatabase })
    });
  });

  it('submits the exact required configuration contract', async () => {
    apiFetch.mockResolvedValue(
      jsonResponse({
        operationId: 'setup-1',
        state: 'awaiting_restart',
        phase: 'application_starting',
        nextPollAfterMillis: 500,
        exportAvailable: false
      })
    );
    const configuration = configurationFixture();

    await configureSetup(configuration);

    expect(apiFetch).toHaveBeenCalledWith('/api/setup/configuration', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(configuration)
    });
  });

  it('creates the first administrator with the exact no-store contract', async () => {
    apiFetch.mockResolvedValue(jsonResponse({ username: 'operator', phase: 'optional_configuration' }));

    await expect(createSetupAdministrator({ username: 'operator', password: 'request-secret' })).resolves.toEqual({
      username: 'operator',
      phase: 'optional_configuration'
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/setup/administrator', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'operator', password: 'request-secret' })
    });
  });

  it('submits only the entered optional sections with the exact no-store contract', async () => {
    apiFetch.mockResolvedValue(jsonResponse(optionsResponseFixture()));
    const request = {
      publicAccess: { publicBaseUrl: 'https://hertzbeat.example.test' },
      retention: { days: 30 }
    };

    await expect(saveSetupOptions(request)).resolves.toMatchObject({ phase: 'optional_configuration' });
    expect(apiFetch).toHaveBeenCalledWith('/api/setup/options', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request)
    });
  });

  it('completes setup with the exact warning acknowledgement contract', async () => {
    apiFetch.mockResolvedValue(
      jsonResponse({
        phase: 'complete',
        completedAt: '2026-08-09T08:00:00Z',
        loginPath: '/passport/login',
        username: 'operator'
      })
    );
    const request = {
      expectedPhase: 'optional_configuration' as const,
      acknowledgedWarnings: ['h2_non_production' as const]
    };

    await expect(completeSetup(request)).resolves.toMatchObject({ phase: 'complete', username: 'operator' });
    expect(apiFetch).toHaveBeenCalledWith('/api/setup/complete', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request)
    });
  });

  it('returns only safe attachment metadata and an opaque export blob', async () => {
    apiFetch.mockResolvedValue(
      new Response('secret artifact', {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
          'Content-Disposition': 'attachment; filename="hertzbeat-setup.yml"',
          'Content-Type': 'application/yaml'
        }
      })
    );
    const request = { format: 'yaml' as const, configuration: configurationFixture() };

    const artifact = await exportSetupConfiguration(request);

    expect(artifact.fileName).toBe('hertzbeat-setup.yml');
    expect(artifact.mediaType).toBe('application/yaml');
    expect(artifact.blob).toMatchObject({ size: 15, type: 'application/yaml' });
    expect(apiFetch).toHaveBeenCalledWith('/api/setup/export', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request)
    });
  });

  it('rejects unsafe export attachment metadata without reading it as text', async () => {
    apiFetch.mockResolvedValue(
      new Response('not inspected', {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
          'Content-Disposition': 'attachment; filename="../unsafe.yml"',
          'Content-Type': 'application/yaml'
        }
      })
    );
    await expect(
      exportSetupConfiguration({ format: 'yaml', configuration: configurationFixture() })
    ).rejects.toMatchObject({ name: 'SetupRequestError', kind: 'contract' });
  });
});

function configurationFixture() {
  return {
    expectedPhase: 'configuration_required' as const,
    applyMode: 'managed_write' as const,
    managementDatabase: {
      kind: 'mysql' as const,
      jdbcUrl: 'jdbc:mysql://db/hertzbeat',
      username: 'hertzbeat',
      password: 'metadata-secret'
    },
    telemetryStore: {
      kind: 'greptime' as const,
      grpcEndpoints: 'greptime:4001',
      httpEndpoint: 'http://greptime:4000',
      database: 'public',
      username: 'greptime',
      password: 'telemetry-secret'
    }
  };
}

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

function statusFixture() {
  return {
    phase: 'configuration_required',
    observedAt: '2026-08-08T06:00:00Z',
    access: 'local',
    applyMode: 'managed_write',
    writableManagedConfig: true,
    operationId: null,
    errorCode: null,
    managementDatabase: { kind: 'h2', configured: false, source: 'built_in_default', restartRequired: false },
    telemetryStore: { kind: 'greptime', configured: false, source: 'built_in_default', restartRequired: false },
    administratorConfigured: false,
    optional: {
      publicBaseUrlConfigured: false,
      serverOtlpHttpConfigured: false,
      serverOtlpGrpcConfigured: false,
      retentionConfigured: false,
      mailConfigured: false
    },
    pendingWarnings: []
  };
}

function operationFixture() {
  return {
    operationId: 'operation/a',
    state: 'running',
    phase: 'application_starting',
    createdAt: '2026-08-08T06:00:00Z',
    startedAt: '2026-08-08T06:00:01Z',
    completedAt: null,
    errorCode: null,
    nextPollAfterMillis: 500,
    exportAvailable: false
  };
}

function optionsResponseFixture() {
  return {
    publicBaseUrlConfigured: true,
    serverOtlpHttpConfigured: false,
    serverOtlpGrpcConfigured: false,
    retentionConfigured: true,
    mailConfigured: false,
    phase: 'optional_configuration'
  };
}

describe('public setup diagnostics', () => {
  const watch = () => vi.spyOn(console, 'warn').mockImplementation(() => {});
  afterEach(() => {
    vi.restoreAllMocks();
    apiFetch.mockReset();
  });

  it('reports only safe transport diagnostics for the public status entry', async () => {
    const warning = watch();
    apiFetch.mockRejectedValue(new TypeError('private network details'));
    await expect(loadSetupStatus()).rejects.toMatchObject({ kind: 'unavailable' });
    expect(warning.mock.calls).toEqual([
      [
        'Setup status request failed',
        {
          path: '/api/setup/status',
          stage: 'transport',
          errorType: 'TypeError',
          status: null,
          contentType: null
        }
      ]
    ]);
    apiFetch.mockRejectedValue(Object.assign(new Error('sensitive'), { name: 'private-type' }));
    await expect(loadSetupStatus()).rejects.toMatchObject({ kind: 'unavailable' });
    expect(warning).toHaveBeenLastCalledWith(
      'Setup status request failed',
      expect.objectContaining({ errorType: 'Error' })
    );
    expect(JSON.stringify(warning.mock.calls)).not.toMatch(/private|sensitive/u);
  });

  it.each([
    [503, 'text/html; detail=private', 'http', 'text/html'],
    [200, 'application/private', 'contract', 'other']
  ] as const)('records only allowlisted public response metadata at %i', async (status, media, stage, contentType) => {
    const warning = watch();
    apiFetch.mockResolvedValue(
      new Response('private body', { status, headers: { 'Content-Type': media, 'X-Detail': 'private' } })
    );
    await expect(loadSetupStatus()).rejects.toMatchObject({ kind: stage });
    expect(warning.mock.calls).toEqual([
      [
        'Setup status request failed',
        {
          path: '/api/setup/status',
          stage,
          errorType: 'SetupRequestError',
          status,
          contentType
        }
      ]
    ]);
  });

  it('does not report other endpoints or cancelled status reads, including during the response body', async () => {
    const warning = watch();
    apiFetch.mockRejectedValue(new Error('private'));
    await expect(loadSetupOperation('private')).rejects.toMatchObject({ kind: 'unavailable' });
    const cancel = new DOMException('cancelled', 'AbortError');
    apiFetch.mockRejectedValue(cancel);
    await expect(loadSetupStatus()).rejects.toBe(cancel);
    const response = jsonResponse({});
    vi.spyOn(response, 'json').mockRejectedValue(cancel);
    apiFetch.mockResolvedValue(response);
    await expect(loadSetupStatus()).rejects.toBe(cancel);
    const failed = jsonResponse({}, 503);
    vi.spyOn(failed, 'json').mockRejectedValue(cancel);
    apiFetch.mockResolvedValue(failed);
    await expect(loadSetupStatus()).rejects.toBe(cancel);
    expect(warning).not.toHaveBeenCalled();
  });

  it('keeps transport error classification even when diagnostic reporting fails', async () => {
    watch().mockImplementation(() => {
      throw new Error('unable to log');
    });
    apiFetch.mockRejectedValue(new TypeError());
    await expect(loadSetupStatus()).rejects.toMatchObject({ kind: 'unavailable' });
  });
});
