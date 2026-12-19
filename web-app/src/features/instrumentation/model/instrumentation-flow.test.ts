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

import {
  applicationQuestionOptions,
  answerApplicationQuestion,
  buildDetectionRequest,
  buildQueryJump,
  buildRenderRequest,
  draftReady,
  previousApplicationSelection,
  selectSource,
  selectedRecipePlatforms
} from './instrumentation-flow';
import { materializeBlock } from './instrumentation-instructions';
import type { CatalogResponse } from './instrumentation-v2-contract';

describe('instrumentation v2 flow', () => {
  it('skips application dimensions for quick start and existing OpenTelemetry', () => {
    expect(selectSource(catalog, 'quick_start')).toMatchObject({
      sourceId: 'quick_start',
      sourceKind: 'quick_start',
      recipeId: 'opentelemetry_telemetrygen'
    });
    expect(selectSource(catalog, 'opentelemetry_collector')).toMatchObject({
      sourceId: 'opentelemetry_collector',
      sourceKind: 'existing_opentelemetry',
      recipeId: 'opentelemetry_collector'
    });
  });

  it.each(['quick_start', 'opentelemetry_collector'])(
    'requires the operator to choose the sender CPU for %s',
    source => {
      const catalogFor = (platforms: string[]) => ({
        ...catalog,
        recipes: catalog.recipes.map(recipe => ({ ...recipe, platforms }))
      });
      for (const options of [
        ['linux_amd64', 'linux_arm64'],
        ['linux_arm64', 'linux_amd64']
      ]) {
        const draft = selectSource(catalogFor(options), source);
        expect(draft.platform).toBeUndefined();
      }
      expect(selectSource(catalogFor(['linux_arm64']), source).platform).toBe('linux_arm64');
    }
  );

  it('asks only source-scoped unresolved application dimensions', () => {
    const start = selectSource(catalog, 'java');
    expect(start).toMatchObject({ sourceId: 'java', sourceKind: 'application', language: 'java' });
    expect(applicationQuestionOptions(catalog, start, 'framework')).toEqual(['spring_boot', 'java_jar']);
    expect(applicationQuestionOptions(catalog, start, 'method')).toEqual([]);
    const spring = answerApplicationQuestion(start, catalog, 'framework', 'spring_boot');
    expect(spring).toMatchObject({ language: 'java', framework: 'spring_boot' });
    expect(spring.recipeId).toBeUndefined();
    expect(spring.environment).toBeUndefined();
    expect(applicationQuestionOptions(catalog, spring, 'environment')).toEqual(['docker', 'kubernetes']);
    expect(answerApplicationQuestion(spring, catalog, 'environment', 'docker')).toMatchObject({
      environment: 'docker',
      recipeId: 'java_spring'
    });
    const jar = answerApplicationQuestion(start, catalog, 'framework', 'java_jar');
    expect(jar).toMatchObject({ language: 'java', framework: 'java_jar' });
    expect(jar.recipeId).toBe('java_jar_sdk');
  });

  it('steps back through application choices before returning to the source directory', () => {
    const start = selectSource(catalog, 'java');
    const spring = answerApplicationQuestion(start, catalog, 'framework', 'spring_boot');
    const docker = answerApplicationQuestion(spring, catalog, 'environment', 'docker');

    const beforeEnvironment = previousApplicationSelection(docker, catalog);
    expect(beforeEnvironment).toMatchObject({
      sourceId: 'java',
      framework: 'spring_boot'
    });
    expect(beforeEnvironment).not.toHaveProperty('environment');
    expect(beforeEnvironment).not.toHaveProperty('recipeId');
    const beforeFramework = previousApplicationSelection(spring, catalog);
    expect(beforeFramework).toMatchObject({ sourceId: 'java' });
    expect(beforeFramework).not.toHaveProperty('framework');
    expect(beforeFramework).not.toHaveProperty('recipeId');
    expect(previousApplicationSelection(start, catalog).sourceId).toBeUndefined();
  });

  it('blocks unsupported catalog entries from selection', () => {
    expect(() => selectSource(catalog, 'fluent_bit')).toThrow('Instrumentation source is unavailable');
  });

  it('preserves the complete service identity for render and detection', () => {
    const start = selectSource(catalog, 'java');
    const spring = answerApplicationQuestion(start, catalog, 'framework', 'spring_boot');
    const docker = answerApplicationQuestion(spring, catalog, 'environment', 'docker');
    const service = {
      name: 'checkout',
      namespace: 'payments',
      environment: 'production',
      serviceInstanceId: 'checkout-7d9',
      endpoint: '/checkout'
    };
    const draft = { ...docker, intakeProfileId: 'server-default', service };

    expect(buildRenderRequest(draft).service).toEqual(service);
    expect(buildDetectionRequest(draft, 1000)).toMatchObject({ startedAt: 1000, service });
    expect(JSON.stringify(buildRenderRequest(draft))).not.toContain('token');
    expect(JSON.stringify(buildDetectionRequest(draft, 1000))).not.toContain('token');
  });

  it('keeps the complete service identity through source, application answer, and Back transitions', () => {
    const service = {
      name: 'checkout',
      namespace: 'payments',
      environment: 'production',
      serviceInstanceId: 'checkout-7d9',
      endpoint: '/checkout'
    };
    const start = selectSource(catalog, 'java', { ...selectSource(catalog, 'opentelemetry_collector'), service });
    const spring = answerApplicationQuestion(start, catalog, 'framework', 'spring_boot');
    const docker = answerApplicationQuestion(spring, catalog, 'environment', 'docker');

    expect(start.service).toEqual(service);
    expect(spring.service).toEqual(service);
    expect(docker.service).toEqual(service);
    expect(previousApplicationSelection(docker, catalog).service).toEqual(service);
    expect(selectSource(catalog, 'opentelemetry_collector', docker).service).toEqual(service);
  });

  it('drops only the route when switching to quick start, before validation or requests', () => {
    const service = { name: 'checkout', namespace: 'shop', environment: 'prod', serviceInstanceId: 'worker-1' };
    const previous = {
      ...selectSource(catalog, 'opentelemetry_collector'),
      intakeProfileId: 'server-default',
      service: { ...service, endpoint: '/orders?invalid' }
    };
    const demo = selectSource(catalog, 'quick_start', previous);
    expect(demo.service).toStrictEqual(service);
    expect(previous.service.endpoint).toBe('/orders?invalid');
    expect(draftReady(demo)).toBe(true);
    expect(buildRenderRequest(demo).service).toStrictEqual(service);
    expect(buildDetectionRequest(demo, 1000).service).toStrictEqual(service);
  });

  it('keeps a route while Go choices are unresolved and drops it for generated Docker instrumentation', () => {
    const recipe = {
      ...catalog.recipes.find(item => item.id === 'java_jar_sdk')!,
      id: 'go_go_generic_sdk',
      language: 'go',
      framework: 'go_generic',
      environments: ['vm', 'docker', 'kubernetes']
    };
    const go = {
      ...catalog,
      sources: [source('go', ['applications'], 'application', [recipe.id, 'go_ebpf_preview'])],
      recipes: [recipe, { ...recipe, id: 'go_ebpf_preview', method: 'ebpf' }]
    };
    const service = { name: 'orders', namespace: 'shop', environment: 'prod', endpoint: '/orders/{id}' };
    const previous = {
      intakeProfileId: 'server-default',
      service,
      parameters: { launch: 'script' as const, script: 'run.sh' }
    };
    const sdk = answerApplicationQuestion(selectSource(go, 'go', previous), go, 'method', 'sdk');
    expect(sdk.service).toStrictEqual(service);
    const host = answerApplicationQuestion(sdk, go, 'environment', 'vm');
    expect(buildRenderRequest(host).service).toStrictEqual(service);
    const back = previousApplicationSelection(host, go);
    expect(answerApplicationQuestion(back, go, 'environment', 'kubernetes').service).toStrictEqual(service);
    const sample = { ...host, parameters: { launch: 'sample' as const } };
    for (const target of ['docker', 'kubernetes']) {
      const deployed = answerApplicationQuestion(previousApplicationSelection(sample, go), go, 'environment', target);
      expect(deployed.parameters?.launch).not.toBe('sample');
      const fields =
        target === 'docker'
          ? { image: 'shop/orders' }
          : { deployment: 'orders', container: 'app', kubeNamespace: 'shop' };
      expect(
        buildRenderRequest({ ...deployed, parameters: { ...deployed.parameters, ...fields } }).setup?.launch?.mode
      ).toBe(target);
    }
    const docker = answerApplicationQuestion(back, go, 'environment', 'docker');
    expect(docker.service).not.toHaveProperty('endpoint');
    const ready = { ...docker, parameters: { ...docker.parameters, image: 'shop/orders' } };
    expect(buildRenderRequest(ready).service).not.toHaveProperty('endpoint');
    expect(buildDetectionRequest(ready, 1000).service).not.toHaveProperty('endpoint');
    expect(answerApplicationQuestion(docker, go, 'environment', 'vm').service).not.toHaveProperty('endpoint');
  });

  it('requires the primary service scope while allowing empty optional identity fields', () => {
    const selected = selectSource(catalog, 'opentelemetry_collector');
    const complete = {
      ...selected,
      intakeProfileId: 'server-default',
      service: {
        name: 'checkout',
        namespace: 'payments',
        environment: 'production',
        serviceInstanceId: ' checkout-7d9 ',
        endpoint: ' /checkout '
      }
    };
    const cleared = {
      ...complete,
      service: { ...complete.service, serviceInstanceId: '', endpoint: '' }
    };

    expect(draftReady(complete)).toBe(true);
    expect(buildRenderRequest(complete).service).toEqual({
      name: 'checkout',
      namespace: 'payments',
      environment: 'production',
      serviceInstanceId: 'checkout-7d9',
      endpoint: '/checkout'
    });
    expect(buildRenderRequest(cleared).service).toEqual({
      name: 'checkout',
      namespace: 'payments',
      environment: 'production'
    });
    expect(draftReady({ ...complete, service: { ...complete.service, namespace: ' ' } })).toBe(true);
    expect(draftReady({ ...complete, service: { ...complete.service, environment: ' ' } })).toBe(true);
  });

  it('resolves the recipe before platform selection and exposes platforms for Configure', () => {
    const multiPlatformCatalog = {
      ...catalog,
      recipes: catalog.recipes.map(recipe =>
        recipe.id === 'java_spring' ? { ...recipe, platforms: ['linux_amd64', 'linux_arm64'] } : recipe
      )
    };
    const start = selectSource(multiPlatformCatalog, 'java');
    const spring = answerApplicationQuestion(start, multiPlatformCatalog, 'framework', 'spring_boot');
    const docker = answerApplicationQuestion(spring, multiPlatformCatalog, 'environment', 'docker');

    expect(docker.recipeId).toBe('java_spring');
    expect(docker.platform).toBeUndefined();
    expect(selectedRecipePlatforms(multiPlatformCatalog, docker)).toEqual(['linux_amd64', 'linux_arm64']);
  });

  it('keeps the sender, transport and launch arguments when changing compatible Java choices', () => {
    const spring = {
      ...catalog.recipes.find(entry => entry.id === 'java_spring')!,
      id: 'java_spring_boot_zero_code',
      platforms: ['linux_amd64', 'linux_arm64']
    };
    const jar = { ...spring, id: 'java_java_jar_zero_code', framework: 'java_jar' };
    const both = {
      ...catalog,
      recipes: [spring, jar],
      sources: catalog.sources.map(source => ({ ...source, recipeIds: [spring.id, jar.id] }))
    };
    const start = answerApplicationQuestion(selectSource(both, 'java'), both, 'framework', 'spring_boot');
    const configured = {
      ...answerApplicationQuestion(start, both, 'environment', 'docker'),
      platform: 'linux_arm64',
      parameters: { entrypoint: 'build/orders.jar' },
      transport: 'grpc' as const
    };
    const switched = answerApplicationQuestion(configured, both, 'framework', 'java_jar');
    expect(switched).toEqual({ ...configured, framework: 'java_jar', recipeId: jar.id });
    expect(answerApplicationQuestion(switched, both, 'environment', 'kubernetes')).toEqual({
      ...switched,
      environment: 'kubernetes'
    });
    const restricted = { ...both, recipes: [spring, { ...jar, platforms: ['linux_amd64'], environments: ['vm'] }] };
    expect(answerApplicationQuestion(configured, restricted, 'framework', 'java_jar')).toMatchObject({
      platform: 'linux_amd64',
      environment: 'vm',
      recipeId: jar.id
    });
  });

  it('carries only compatible sender inputs through Back and selecting another source', () => {
    const ids = ['hertzbeat_file_logs', 'hertzbeat_host_metrics'];
    const source = catalog.sources.find(row => row.id === 'opentelemetry_collector')!;
    const recipe = catalog.recipes.find(row => row.id === 'opentelemetry_collector')!;
    const managed = {
      ...catalog,
      sources: [...catalog.sources, ...ids.map(id => ({ ...source, id, recipeIds: [id] }))],
      recipes: [...catalog.recipes, ...ids.map(id => ({ ...recipe, id, platforms: ['linux_amd64', 'linux_arm64'] }))]
    };
    const common = { identity: 'edge', managerHost: 'manager', managerPort: '19481', collectorIp: '127.0.0.1' };
    const values = { ...common, logPath: '/var/log/shop/*.log', pathProfile: 'shop' };
    const draft = {
      ...selectSource(managed, 'hertzbeat_file_logs'),
      parameters: values,
      platform: 'linux_arm64',
      transport: 'http_protobuf' as const
    };
    const back = previousApplicationSelection(draft, managed);
    expect(selectSource(managed, 'hertzbeat_host_metrics', back)).toMatchObject({
      parameters: common,
      platform: 'linux_arm64',
      transport: 'http_protobuf'
    });
    expect(selectSource(managed, 'hertzbeat_host_metrics', back).parameters).toEqual(common);
    expect(selectSource(managed, 'hertzbeat_file_logs', back).parameters).toEqual(values);
    expect(selectSource(managed, 'quick_start', back).parameters).toBeUndefined();
  });

  it('materializes the secret only at copy time and validates it first', () => {
    expect(materializeBlock('token=${HERTZBEAT_TOKEN}', ['authorizationToken'], 'valid-token-123')).toBe(
      'token=valid-token-123'
    );
    expect(() => materializeBlock('token=${HERTZBEAT_TOKEN}', ['authorizationToken'], 'bad token')).toThrow();
    expect(() => materializeBlock('token=${HERTZBEAT_TOKEN}', ['authorizationToken'], 'unsafe/token')).toThrow();
  });

  it('preserves the backend query jump profile and exact window', () => {
    const href = buildQueryJump('logs', {
      serviceName: 'checkout',
      serviceNamespace: 'shop',
      environment: 'prod',
      intakeProfileId: 'server-default',
      collectorId: 'edge',
      serviceInstanceId: 'checkout-1',
      endpoint: '/checkout',
      startedAt: 1000,
      detectedAt: 2000
    });
    expect(Object.fromEntries(new URL(href, 'http://localhost').searchParams)).toMatchObject({
      signal: 'logs',
      intakeProfileId: 'server-default',
      collectorId: 'edge',
      start: '1000',
      end: '2000'
    });
  });

  it.each(['metrics', 'logs', 'traces'] as const)('carries explicitly absent dimensions to %s', signal => {
    const href = buildQueryJump(
      signal,
      {
        serviceName: 'checkout',
        intakeProfileId: 'server-direct',
        serviceInstanceId: 'worker-3',
        endpoint: '/orders/{orderId}',
        startedAt: 1000,
        detectedAt: 4000
      },
      3000,
      'gen'
    );
    const params = new URL(href, 'https://example.test').searchParams;
    expect(params.get('instance')).toBe('worker-3');
    expect(params.get('endpoint')).toBe('/orders/{orderId}');
    expect(params.get('end')).toBe('3000');
    expect(params.get('query')).toBe(signal === 'metrics' ? 'gen' : null);
    if (signal === 'metrics') {
      expect(params.get('metricFilter')).toBe(
        'service_namespace=~"^$",deployment_environment_name=~"^$",hertzbeat_collector_id=~"^$"'
      );
    } else {
      expect(params.get('resourceFilter')).toBe(
        'service.namespace NOT EXISTS AND deployment.environment.name NOT EXISTS AND hertzbeat.collector.id NOT EXISTS'
      );
    }
  });

  it('does not invent a metric name that detection did not return', () => {
    const href = buildQueryJump('metrics', {
      serviceName: 'checkout',
      serviceNamespace: 'shop',
      environment: 'prod',
      intakeProfileId: 'server-default',
      collectorId: 'edge',
      serviceInstanceId: 'checkout-1',
      endpoint: '/checkout',
      startedAt: 1000,
      detectedAt: 2000
    });

    expect(new URL(href, 'http://localhost').searchParams.has('query')).toBe(false);
  });
});

const catalog = {
  schemaVersion: 2,
  groups: [
    { id: 'quick_start', labelKey: 'instrumentation.v2.directory.group.quick_start' },
    { id: 'applications', labelKey: 'instrumentation.v2.directory.group.applications' },
    { id: 'collectors', labelKey: 'instrumentation.v2.directory.group.collectors' },
    { id: 'logs', labelKey: 'instrumentation.v2.directory.group.logs' }
  ],
  sources: [
    source('quick_start', ['quick_start'], 'quick_start', ['opentelemetry_telemetrygen']),
    source('java', ['applications'], 'application', ['java_spring', 'java_jar_sdk']),
    source('opentelemetry_collector', ['collectors'], 'existing_opentelemetry', ['opentelemetry_collector']),
    {
      ...source('fluent_bit', ['logs'], 'existing_opentelemetry', []),
      support: 'unsupported',
      sourceKind: undefined,
      signals: { metrics: 'unsupported', logs: 'unsupported', traces: 'unsupported' }
    }
  ],
  recipes: [
    {
      id: 'opentelemetry_telemetrygen',
      kind: 'quick_start',
      labelKey: 'instrumentation.v2.recipe.opentelemetry_telemetrygen',
      preview: false,
      environments: ['docker'],
      platforms: ['linux_amd64'],
      signals: { metrics: 'supported', logs: 'supported', traces: 'supported' },
      components: [],
      blocksPreview: ['command']
    },
    {
      id: 'java_spring',
      kind: 'application',
      labelKey: 'instrumentation.v2.recipe.java_spring',
      preview: false,
      language: 'java',
      framework: 'spring_boot',
      method: 'zero_code',
      environments: ['docker', 'kubernetes'],
      platforms: ['linux_amd64'],
      signals: { metrics: 'supported', logs: 'preview', traces: 'supported' },
      components: [],
      blocksPreview: ['environment']
    },
    {
      id: 'java_jar_sdk',
      kind: 'application',
      labelKey: 'instrumentation.v2.recipe.java_jar_sdk',
      preview: false,
      language: 'java',
      framework: 'java_jar',
      method: 'sdk',
      environments: ['vm'],
      platforms: ['linux_amd64'],
      signals: { metrics: 'supported', logs: 'preview', traces: 'supported' },
      components: [],
      blocksPreview: ['environment']
    },
    {
      id: 'node_express',
      kind: 'application',
      labelKey: 'instrumentation.v2.recipe.node_express',
      preview: false,
      language: 'nodejs',
      framework: 'express',
      method: 'zero_code',
      environments: ['docker'],
      platforms: ['linux_amd64'],
      signals: { metrics: 'supported', logs: 'supported', traces: 'supported' },
      components: [],
      blocksPreview: ['environment']
    },
    {
      id: 'opentelemetry_collector',
      kind: 'existing_opentelemetry',
      labelKey: 'instrumentation.v2.recipe.opentelemetry_collector',
      preview: false,
      environments: [],
      platforms: [],
      signals: { metrics: 'supported', logs: 'supported', traces: 'supported' },
      components: [],
      blocksPreview: ['code']
    }
  ]
} satisfies CatalogResponse;

function source(
  id: string,
  groupIds: string[],
  sourceKind: 'quick_start' | 'application' | 'existing_opentelemetry',
  recipeIds: string[]
) {
  return {
    id,
    labelKey: `instrumentation.v2.directory.source.${id}`,
    descriptionKey: `instrumentation.v2.directory.source.${id}_description`,
    iconKey: id.replaceAll('_', '-'),
    groupIds,
    support: 'supported' as const,
    sourceKind,
    recipeIds,
    signals: { metrics: 'supported' as const, logs: 'supported' as const, traces: 'supported' as const }
  };
}
