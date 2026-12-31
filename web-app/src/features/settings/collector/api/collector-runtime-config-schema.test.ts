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

import { buildManagedOtelRuntimeConfigUpdate, parseManagedOtelRuntimeConfig } from './collector-runtime-config-schema';
import { buildManagedOtelFileLogSourcesUpdate } from './collector-file-log-source-schema';
import { buildManagedOtelPrometheusTargetsUpdate } from './collector-prometheus-source-schema';

describe('managed Collector runtime config schema', () => {
  it('updates only editable core fields in the current runtime contract', () => {
    const initial = runtimeConfig({ schemaVersion: 3, revision: 7, environment: '' });

    const parsed = parseManagedOtelRuntimeConfig(initial);
    const update = buildManagedOtelRuntimeConfigUpdate(parsed, {
      environment: 'staging',
      hostMetricsEnabled: true,
      hostMetricsIntervalSeconds: 45,
      hostMetricsScrapers: ['CPU', 'MEMORY'],
      resourceDetectors: ['SYSTEM', 'DOCKER'],
      telemetryFilterPresets: ['HEALTH_CHECK_TRACES']
    });

    expect(update).toEqual({
      ...initial,
      schemaVersion: 3,
      revision: 8,
      environment: 'staging',
      hostMetricsInterval: 'PT45S',
      hostMetricsScrapers: ['CPU', 'MEMORY'],
      resourceDetectors: ['SYSTEM', 'DOCKER'],
      telemetryFilterPresets: ['HEALTH_CHECK_TRACES']
    });
    expect(update?.prometheusTargets).toEqual(initial.prometheusTargets);
    expect(update?.fileLogSources).toEqual(initial.fileLogSources);
  });

  it('preserves schema-3 source policy fields including secret reference names without exposing values', () => {
    const current = runtimeConfig({
      prometheusTargets: [
        {
          name: 'payments',
          endpoint: 'https://payments.internal:9464/metrics',
          interval: 'PT30S',
          timeout: 'PT5S',
          headerSecretRefs: { 'X-Scrape-Key': 'payments-key-ref' },
          tlsCaProfile: 'internal-ca'
        }
      ]
    });

    const update = buildManagedOtelRuntimeConfigUpdate(parseManagedOtelRuntimeConfig(current), coreDraft());

    expect(update).toMatchObject({
      schemaVersion: 3,
      revision: 8,
      prometheusTargets: current.prometheusTargets,
      fileLogSources: current.fileLogSources
    });
    expect(JSON.stringify(update)).not.toContain('secretValue');
  });

  it.each([
    ['unknown top-level field', { token: 'must-not-enter-ui' }],
    ['unsupported schema', { schemaVersion: 4 }],
    ['nonpositive revision', { revision: 0 }],
    ['unsafe host interval', { hostMetricsInterval: 'PT9S' }],
    ['fractional host interval', { hostMetricsInterval: 'PT10.5S' }],
    ['unsafe environment', { environment: 'prod\nprocessors: injected' }],
    ['unknown detector', { resourceDetectors: ['SYSTEM', 'KUBERNETES'] }],
    ['duplicate scraper', { hostMetricsScrapers: ['CPU', 'CPU'] }],
    ['enabled host metrics without scraper', { hostMetricsEnabled: true, hostMetricsScrapers: [] }]
  ])('rejects %s', (_label, change) => {
    expect(parseManagedOtelRuntimeConfig({ ...runtimeConfig(), ...change })).toBeNull();
  });

  it('rejects unsafe, duplicate, excessive, or credential-bearing source definitions', () => {
    expect(
      parseManagedOtelRuntimeConfig(
        runtimeConfig({
          prometheusTargets: [target({ endpoint: 'https://user:secret@example.test/metrics' })]
        })
      )
    ).toBeNull();
    expect(
      parseManagedOtelRuntimeConfig(
        runtimeConfig({ prometheusTargets: [target(), target({ endpoint: 'https://other.example.test/metrics' })] })
      )
    ).toBeNull();
    expect(
      parseManagedOtelRuntimeConfig(
        runtimeConfig({ prometheusTargets: Array.from({ length: 33 }, (_, i) => target({ name: `target-${i}` })) })
      )
    ).toBeNull();
    expect(
      parseManagedOtelRuntimeConfig(
        runtimeConfig({
          fileLogSources: Array.from({ length: 17 }, (_, i) => ({ name: `log-${i}`, pathProfile: 'app-logs' }))
        })
      )
    ).toBeNull();
  });

  it.each([
    { timeout: 'PT31S' },
    { headerSecretRefs: { Authorization: 'credential-ref' } },
    { headerSecretRefs: { 'X-Key': 'one', 'x-key': 'two' } },
    { headerSecretRefs: { 'X-Key': 'unsafe ref' } },
    { headerSecretRefs: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`X-Key-${i}`, `ref-${i}`])) },
    { tlsCaProfile: 'unsafe profile' }
  ])('rejects unsafe advanced Prometheus policy %#', change => {
    expect(parseManagedOtelRuntimeConfig(runtimeConfig({ prometheusTargets: [target(change)] }))).toBeNull();
  });

  it.each([1, 2, 4])('rejects unsupported configuration schema %i even with default settings', schemaVersion => {
    expect(parseManagedOtelRuntimeConfig({ ...runtimeConfig({ environment: '' }), schemaVersion })).toBeNull();
  });

  it.each([1, 2, 4])('refuses to rewrite a stale cached schema %i during edits', schemaVersion => {
    const cached = parseManagedOtelRuntimeConfig(runtimeConfig());
    if (!cached) throw new Error('Expected a valid starting configuration');
    Object.assign(cached, { schemaVersion });

    expect.soft(buildManagedOtelRuntimeConfigUpdate(cached, coreDraft())).toBeNull();
    expect.soft(buildManagedOtelPrometheusTargetsUpdate(cached, [prometheusDraft()])).toBeNull();
    expect.soft(buildManagedOtelFileLogSourcesUpdate(cached, [{ name: 'checkout', pathProfile: 'logs' }])).toBeNull();
  });

  it('rejects an invalid editable draft instead of dropping preserved fields', () => {
    expect(
      buildManagedOtelRuntimeConfigUpdate(parseManagedOtelRuntimeConfig(runtimeConfig()), {
        ...coreDraft(),
        hostMetricsIntervalSeconds: 10.5
      })
    ).toBeNull();
  });

  it('replaces only Prometheus targets while upgrading revision and preserving core and FileLog exactly', () => {
    const current = parseManagedOtelRuntimeConfig(runtimeConfig());
    const update = buildManagedOtelPrometheusTargetsUpdate(current, [
      prometheusDraft({
        name: 'checkout',
        headerSecretRefs: [{ headerName: 'X-Scrape-Key', secretReferenceName: 'checkout-key-ref' }]
      })
    ]);

    expect(update).toEqual({
      ...current,
      schemaVersion: 3,
      revision: 8,
      prometheusTargets: [
        {
          name: 'checkout',
          endpoint: 'https://payments.example.test:9464/metrics',
          interval: 'PT30S',
          timeout: 'PT10S',
          headerSecretRefs: { 'X-Scrape-Key': 'checkout-key-ref' },
          tlsCaProfile: ''
        }
      ]
    });
    expect(update?.fileLogSources).toEqual(current?.fileLogSources);
    expect(update?.environment).toBe(current?.environment);
    expect(update?.hostMetricsScrapers).toEqual(current?.hostMetricsScrapers);
  });

  it('keeps target order exact and treats target names as case-sensitive', () => {
    const update = buildManagedOtelPrometheusTargetsUpdate(parseManagedOtelRuntimeConfig(runtimeConfig()), [
      prometheusDraft({ name: 'Payments' }),
      prometheusDraft({ name: 'payments', endpoint: 'https://second.example.test/metrics' })
    ]);

    expect(update?.prometheusTargets.map(target => target.name)).toEqual(['Payments', 'payments']);
  });

  it.each([
    ['credential URL', [prometheusDraft({ endpoint: 'https://user:secret@example.test/metrics' })]],
    ['timeout beyond interval', [prometheusDraft({ intervalSeconds: 10, timeoutSeconds: 11 })]],
    [
      'reserved header',
      [prometheusDraft({ headerSecretRefs: [{ headerName: 'Authorization', secretReferenceName: 'ref' }] })]
    ],
    [
      'duplicate header',
      [
        prometheusDraft({
          headerSecretRefs: [
            { headerName: 'X-Key', secretReferenceName: 'one' },
            { headerName: 'x-key', secretReferenceName: 'two' }
          ]
        })
      ]
    ],
    ['secret-shaped extra field', [{ ...prometheusDraft(), secretValue: 'must-not-enter-config' }]],
    ['more than 32 targets', Array.from({ length: 33 }, (_, index) => prometheusDraft({ name: `target-${index}` }))]
  ])('rejects unsafe Prometheus editor draft: %s', (_label, draft) => {
    expect(buildManagedOtelPrometheusTargetsUpdate(parseManagedOtelRuntimeConfig(runtimeConfig()), draft)).toBeNull();
  });

  it('replaces only FileLog sources while upgrading revision and preserving core and Prometheus exactly', () => {
    const current = parseManagedOtelRuntimeConfig(runtimeConfig());
    const update = buildManagedOtelFileLogSourcesUpdate(current, [{ name: 'checkout', pathProfile: 'checkout-logs' }]);

    expect(update).toEqual({
      ...current,
      schemaVersion: 3,
      revision: 8,
      fileLogSources: [{ name: 'checkout', pathProfile: 'checkout-logs' }]
    });
    expect(update?.prometheusTargets).toEqual(current?.prometheusTargets);
    expect(update?.hostMetricsScrapers).toEqual(current?.hostMetricsScrapers);
  });

  it('keeps FileLog order exact and treats source names as case-sensitive', () => {
    const update = buildManagedOtelFileLogSourcesUpdate(parseManagedOtelRuntimeConfig(runtimeConfig()), [
      { name: 'Payments', pathProfile: 'payments-upper' },
      { name: 'payments', pathProfile: 'payments-lower' }
    ]);

    expect(update?.fileLogSources.map(source => source.name)).toEqual(['Payments', 'payments']);
  });

  it.each([
    ['unsafe source name', [{ name: 'system logs', pathProfile: 'system-logs' }]],
    ['raw path-shaped profile', [{ name: 'system', pathProfile: '/var/log/system.log' }]],
    [
      'duplicate source name',
      [
        { name: 'system', pathProfile: 'system-logs' },
        { name: 'system', pathProfile: 'system-audit' }
      ]
    ],
    ['path-shaped extra field', [{ name: 'system', pathProfile: 'system-logs', path: '/var/log/system.log' }]],
    [
      'more than 16 sources',
      Array.from({ length: 17 }, (_, index) => ({ name: `source-${index}`, pathProfile: `profile-${index}` }))
    ]
  ])('rejects unsafe FileLog editor draft: %s', (_label, draft) => {
    expect(buildManagedOtelFileLogSourcesUpdate(parseManagedOtelRuntimeConfig(runtimeConfig()), draft)).toBeNull();
  });
});

function runtimeConfig(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 3,
    revision: 7,
    hostMetricsEnabled: true,
    hostMetricsInterval: 'PT30S',
    prometheusTargets: [target()],
    fileLogSources: [{ name: 'payments', pathProfile: 'payments-logs' }],
    environment: 'production',
    resourceDetectors: ['ENV', 'SYSTEM'],
    telemetryFilterPresets: [],
    hostMetricsScrapers: ['CPU', 'DISK', 'FILESYSTEM', 'LOAD', 'MEMORY', 'NETWORK', 'PAGING', 'PROCESSES'],
    ...overrides
  };
}

function target(overrides: Record<string, unknown> = {}) {
  return {
    name: 'payments',
    endpoint: 'https://payments.example.test:9464/metrics',
    interval: 'PT30S',
    timeout: 'PT10S',
    headerSecretRefs: {},
    tlsCaProfile: '',
    ...overrides
  };
}

function coreDraft() {
  return {
    environment: 'production',
    hostMetricsEnabled: true,
    hostMetricsIntervalSeconds: 30,
    hostMetricsScrapers: ['CPU', 'MEMORY'] as const,
    resourceDetectors: ['ENV', 'SYSTEM'] as const,
    telemetryFilterPresets: [] as const
  };
}

function prometheusDraft(overrides: Record<string, unknown> = {}) {
  return {
    name: 'payments',
    endpoint: 'https://payments.example.test:9464/metrics',
    intervalSeconds: 30,
    timeoutSeconds: 10,
    headerSecretRefs: [],
    tlsCaProfile: '',
    ...overrides
  };
}
