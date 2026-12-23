/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { activeSetupFields, guideSetup, setupReady, sharedParameters } from './instrumentation-setup';
import { launchModes, selectLaunch, validLaunchField, type LaunchField } from './instrumentation-launch';

describe('guided launch selection', () => {
  it('starts C++ with the existing target and keeps it out of sample and launch commands', () => {
    const id = 'cpp_sdk';
    expect(launchModes(id, 'vm')[0]).toBe('integrate');
    expect(activeSetupFields(id, undefined, 'vm')).toEqual(['cmakeTarget']);
    expect(setupReady(id, undefined, 'vm')).toBe(false);
    const project = { cmakeTarget: 'inventory-api' };
    expect(guideSetup(id, project, undefined, 'vm')).toEqual({
      launch: { mode: 'integrate', target: 'inventory-api' }
    });
    const sample = selectLaunch(project, 'sample');
    expect(guideSetup(id, sample, undefined, 'vm')).toEqual({});
    expect(guideSetup(id, selectLaunch(sample, 'integrate'), undefined, 'vm')).toEqual(
      guideSetup(id, project, undefined, 'vm')
    );
    expect(guideSetup(id, selectLaunch(project, 'script'), undefined, 'vm')).toEqual({
      launch: { mode: 'script', target: 'start.sh' }
    });
  });
  const spring = 'java_spring_boot_zero_code';
  it('asks only for inputs used by the selected launcher and retains an existing jar name', () => {
    const script = selectLaunch({ entrypoint: 'my-app.jar' }, 'script');
    expect(launchModes(spring, 'vm')).toContain('systemd');
    expect(setupReady(spring, { ...script, script: '../run.sh' }, 'vm')).toBe(false);
    const draft = { ...script, script: 'bin/run.sh' };
    expect(guideSetup(spring, draft, undefined, 'vm')).toEqual({ launch: { mode: 'script', target: 'bin/run.sh' } });
    const service = selectLaunch(draft, 'systemd');
    expect(setupReady(spring, service, 'vm')).toBe(false);
    expect(setupReady(spring, { ...service, unit: 'api.service' }, 'vm')).toBe(true);
    expect(guideSetup(spring, selectLaunch(service, 'direct'), undefined, 'vm')).toEqual({ entrypoint: 'my-app.jar' });
  });
});

describe('launcher-specific configuration', () => {
  const spring = 'java_spring_boot_zero_code';

  it('keeps compatible inputs without serializing other services or application entry points', () => {
    const draft = {
      entrypoint: 'shop.jar',
      script: 'scripts/launch.sh',
      unit: 'shop.service',
      image: 'store/orders:1.0',
      deployment: 'orders',
      kubeNamespace: 'shop',
      container: 'api',
      launch: 'script' as const
    };
    expect(sharedParameters(['java_java_jar_zero_code'], draft)).toEqual({
      entrypoint: 'shop.jar',
      launch: 'script',
      script: 'scripts/launch.sh'
    });
    expect(sharedParameters(['nodejs_express_zero_code'], draft)).toEqual({
      launch: 'script',
      script: 'scripts/launch.sh'
    });
    expect(guideSetup(spring, draft, 'grpc', 'docker')).toEqual({
      transport: 'grpc',
      launch: { mode: 'docker', target: draft.image },
      entrypoint: 'shop.jar'
    });
    expect(guideSetup(spring, draft, 'http_protobuf', 'kubernetes')).toEqual({
      transport: 'http_protobuf',
      launch: { mode: 'kubernetes', target: 'orders', namespace: 'shop', container: 'api' }
    });
    expect(guideSetup(spring, draft, 'grpc', 'vm')).toEqual({
      transport: 'grpc',
      launch: { mode: 'script', target: draft.script }
    });
  });

  it('drops manager settings only from merge requests and keeps the chosen file and offsets', () => {
    const recipe = 'hertzbeat_file_logs';
    const draft = {
      launch: 'merge' as const,
      identity: 'edge',
      managerHost: 'localhost',
      managerPort: '1158',
      logPath: '/var/log/orders/*.log',
      pathProfile: 'orders'
    };
    expect(activeSetupFields(recipe, draft, 'vm')).toEqual(['logPath', 'pathProfile']);
    expect(setupReady(recipe, draft, 'vm')).toBe(true);
    expect(guideSetup(recipe, draft, 'grpc', 'vm')).toEqual({
      transport: 'grpc',
      launch: { mode: 'merge' },
      hybrid: { logPath: draft.logPath, pathProfile: 'orders' }
    });
    expect(guideSetup(recipe, selectLaunch(draft, 'fresh'), 'grpc', 'vm')).toEqual({
      transport: 'grpc',
      hybrid: {
        logPath: draft.logPath,
        pathProfile: 'orders',
        identity: 'edge',
        managerHost: 'localhost',
        managerPort: 1158
      }
    });
  });

  it('uses distinct values for a receiver target and its deployment', () => {
    const form = { launch: 'merge' as const, metricsUrl: 'http://127.0.0.1:19502/metrics' };
    const recipe = 'hertzbeat_prometheus';
    expect(setupReady(recipe, form, 'vm')).toBe(true);
    expect(guideSetup(recipe, form, undefined, 'vm')).toEqual({
      launch: { mode: 'merge' },
      hybrid: { metricsUrl: form.metricsUrl, intervalSeconds: 15, timeoutSeconds: 5 }
    });
    expect(setupReady(recipe, selectLaunch(form, 'fresh'), 'vm')).toBe(false);
  });
});

const cases: [LaunchField, string, string][] = [
  ['cmakeTarget', 'order-worker_2.0', '-B'],
  ['script', 'bin/checkout.sh', '../secret.sh'],
  ['serverHome', '/srv/tomcat', '/srv/../tmp'],
  ['unit', 'api@blue.service', 'api.timer'],
  ['module', 'orders.wsgi:application', 'orders:create_app()'],
  ['image', 'registry.example:5000/shop/orders:1.2', '--privileged'],
  ['npmScript', 'dev:orders', '--ignore-scripts'],
  ['processName', 'orders', 'all'],
  ['vectorInput', 'existing.file', 'hertzbeat_resource_logs'],
  ['logTag', 'orders.api', '*'],
  ['composeService', 'orders', '--all'],
  ['container', 'orders', 'api:test'],
  ['deployment', 'orders', 'UpperCase'],
  ['kubeNamespace', 'orders', '-default']
];

it.each(cases)('checks %s before generating executable text', (key, good, bad) => {
  expect(validLaunchField(key, good)).toBe(true);
  for (const value of [bad, '', 'x'.repeat(257), good + '\n', good + ';id', good + '$(pwd)', good + ' --all']) {
    expect(validLaunchField(key, value), value).toBe(false);
  }
});

it('requires a release browser case for every additional launch option', () => {
  const groups = JSON.parse(readFileSync('../e2e/release/launch.json', 'utf8')) as Record<
    string,
    Record<string, string[]>
  >;
  const seen = new Set<string>();
  for (const [id, cases] of Object.values(groups).flatMap(group => Object.entries(group))) {
    expect(seen.has(id), id).toBe(false);
    seen.add(id);
    const host = launchModes(id, 'vm').filter(key => !['direct', 'fresh', 'sample'].includes(key));
    const modes =
      host.includes('merge') || (id.endsWith('_sdk') && !id.startsWith('go_'))
        ? host
        : [...host, ...launchModes(id, 'docker'), ...launchModes(id, 'kubernetes')];
    expect([...cases].sort(), id).toEqual([...modes].sort());
  }
  expect(seen.size).toBe(27);
});
