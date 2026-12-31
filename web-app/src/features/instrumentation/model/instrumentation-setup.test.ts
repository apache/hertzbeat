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
import { senderSignals } from './instrumentation-guided-flow';
import {
  guideSetup,
  hasExample,
  hasRouteFilter,
  setupReady,
  validSetupField,
  collectorChecks
} from './instrumentation-setup';

const base = { identity: 'edge-01', managerHost: 'hb.example.org' };

describe('service route filter', () => {
  it.each(['cpp_sdk', 'go_go_generic_sdk', 'ruby_sdk', 'rust_sdk', 'elixir_sdk', 'swift_sdk'])(
    'offers routes only for existing instrumented processes on %s hosts',
    id => {
      expect(hasRouteFilter(id, undefined, 'vm')).toBe(false);
      for (const launch of ['integrate', 'sample'] as const) expect(hasRouteFilter(id, { launch }, 'vm')).toBe(false);
      for (const launch of ['script', 'systemd'] as const) expect(hasRouteFilter(id, { launch }, 'vm')).toBe(true);
    }
  );

  it.each([
    'java_java_jar_zero_code',
    'java_spring_boot_zero_code',
    'nodejs_nodejs_zero_code',
    'nodejs_express_zero_code',
    'dotnet_aspnet_core_zero_code',
    'php_php_generic_zero_code',
    'php_laravel_zero_code'
  ])('keeps the route for the user application but skips the standalone %s example', id => {
    expect(hasRouteFilter(id, undefined, 'vm')).toBe(true);
    expect(hasRouteFilter(id, { example: true }, 'vm')).toBe(false);
  });

  it('uses the actual launcher and distinguishes generated Go operations from a deployed image', () => {
    const id = 'go_go_generic_sdk';
    expect(hasRouteFilter(id, { launch: 'script' }, 'docker')).toBe(false);
    expect(hasRouteFilter(id, { launch: 'compose' }, 'docker')).toBe(false);
    expect(hasRouteFilter(id, { launch: 'integrate' }, 'kubernetes')).toBe(true);
    expect(hasRouteFilter('generic_generic_sdk_preview', undefined, 'docker')).toBe(true);
    expect(hasRouteFilter('php_laravel_zero_code', { launch: 'queue' }, 'vm')).toBe(false);
  });

  it('keeps routes on forwarding and log templates that carry http.route', () => {
    for (const id of [
      'opentelemetry_collector',
      'hertzbeat_hybrid_collector',
      'logstash',
      'fluent_bit',
      'fluentd',
      'syslog',
      'vector'
    ]) {
      expect(hasRouteFilter(id), id).toBe(true);
    }
    for (const id of ['hertzbeat_file_logs', 'hertzbeat_host_metrics', 'hertzbeat_prometheus', 'nginx']) {
      expect(hasRouteFilter(id), id).toBe(false);
    }
  });
});

describe('user-supplied Linux setup', () => {
  it.each(['go', 'dotnet'])('shows the log boundary for %s before generating a guide', id => {
    const all = { metrics: 'supported', logs: 'supported', traces: 'supported' } as const;
    const limited = { ...all, logs: 'preview' };
    expect(senderSignals(all, id, 'vm', 'linux_arm64')).toEqual(all);
    expect(senderSignals(all, id, 'docker', 'linux_arm64')).toEqual(limited);
    expect(senderSignals(all, id, 'vm', 'linux_amd64')).toEqual(limited);
    expect(senderSignals(all, id, 'vm')).toEqual(limited);
    expect(senderSignals({ ...all, logs: 'unsupported' }, id, 'vm', 'linux_arm64').logs).toBe('unsupported');
    expect(senderSignals(all, 'java', 'docker', 'linux_amd64')).toEqual(all);
  });

  it('keeps only the promised signals in preview on a newly configurable sender', () => {
    const logs = { metrics: 'unsupported', logs: 'supported', traces: 'unsupported' } as const;
    const platforms = ['linux_amd64'];
    for (const platform of [undefined, 'linux_amd64']) {
      expect(senderSignals(logs, undefined, 'vm', platform, platforms)).toEqual({ ...logs, logs: 'preview' });
    }
    expect(senderSignals(logs, undefined, 'vm', 'linux_arm64', platforms)).toEqual(logs);
  });

  it('uses a real Python entry file and requires the absolute path of a Go eBPF target', () => {
    for (const [recipe, entrypoint] of [
      ['python_django_zero_code', 'shop/manage.py'],
      ['python_flask_zero_code', 'shop/api.py'],
      ['go_ebpf_preview', '/opt/bin/order-api']
    ] as const) {
      expect(hasExample(recipe, 'vm')).toBe(false);
      const settings = recipe === 'python_django_zero_code' ? { djangoSettingsModule: 'orders.settings' } : {};
      expect(setupReady(recipe, { entrypoint, ...settings })).toBe(true);
      expect(guideSetup(recipe, { entrypoint, ...settings })).toEqual({ entrypoint, ...settings });
      for (const invalid of [
        '../app.py',
        '/opt/../worker',
        './a.sh',
        '/opt/$(id)',
        '/opt//checkout',
        'x;ls.py',
        'x.py\n',
        ' '
      ]) {
        expect(setupReady(recipe, { entrypoint: invalid, ...settings })).toBe(false);
      }
    }
    expect(guideSetup('python_django_zero_code', { djangoSettingsModule: 'shop.settings' })).toEqual({
      entrypoint: 'manage.py',
      djangoSettingsModule: 'shop.settings'
    });
    expect(guideSetup('python_flask_zero_code')).toEqual({ entrypoint: 'app.py' });
    expect(setupReady('go_ebpf_preview')).toBe(false);
    expect(setupReady('go_ebpf_preview', { entrypoint: 'server' })).toBe(false);
    expect(
      setupReady('python_django_zero_code', { entrypoint: '/root/manage.py', djangoSettingsModule: 'settings' })
    ).toBe(false);
  });

  it('requires an importable Django settings module before instrumentation in every launch mode', () => {
    const id = 'python_django_zero_code';
    expect(setupReady(id)).toBe(false);
    for (const djangoSettingsModule of [
      '',
      'foo..bar',
      './settings',
      'shop.settings.py',
      'x;exit',
      'app.0bad',
      'a\nb',
      'x'.repeat(257)
    ]) {
      expect(setupReady(id, { djangoSettingsModule }), djangoSettingsModule).toBe(false);
    }
    for (const launch of [
      { launch: 'direct' },
      { launch: 'script', script: 'start.sh' },
      { launch: 'gunicorn', module: 'shop.wsgi:application' },
      { launch: 'docker', image: 'shop:1' },
      { launch: 'compose', composeService: 'web' },
      { launch: 'kubernetes', deployment: 'shop', kubeNamespace: 'dev', container: 'web' }
    ] as const) {
      const environment = ['docker', 'compose'].includes(launch.launch)
        ? 'docker'
        : launch.launch === 'kubernetes'
          ? 'kubernetes'
          : 'vm';
      expect(setupReady(id, launch, environment), launch.launch).toBe(false);
      const settings = { ...launch, djangoSettingsModule: 'shop.settings.prod_2' };
      expect(setupReady(id, settings, environment), launch.launch).toBe(true);
      expect(guideSetup(id, settings, undefined, environment)).toHaveProperty(
        'djangoSettingsModule',
        settings.djangoSettingsModule
      );
      expect(guideSetup('python_flask_zero_code', settings, undefined, environment)).not.toHaveProperty(
        'djangoSettingsModule'
      );
    }
  });
  it.each(['1.2.3.999', 'bad..example', 'example-.test', '-app', 'x'.repeat(64), 'a;true'])(
    'rejects %s before copying the management endpoint into Bash',
    managerHost => expect(setupReady('hertzbeat_hybrid_collector', { ...base, managerHost })).toBe(false)
  );
  it('only offers a local NGINX test for an explicitly supplied safe read-only URL', () => {
    expect(setupReady('nginx', base)).toBe(true);
    expect(guideSetup('nginx', base).hybrid).not.toHaveProperty('requestUrl');
    const requestUrl = 'http://127.0.0.1:18080/orders';
    expect(guideSetup('nginx', { ...base, requestUrl }).hybrid).toHaveProperty('requestUrl', requestUrl);
    for (const url of [
      'https://user:a@example.test/',
      "http://bad.test/'",
      'https://example.test/?key=x',
      'file:///a'
    ]) {
      expect(validSetupField('nginx', 'requestUrl', { requestUrl: url })).toBe(false);
    }
  });

  it('renders only the active launch file and leaves the saved app path untouched', () => {
    const app = { entrypoint: 'services/orders.jar', example: true };
    expect(guideSetup('java_java_jar_zero_code', app, 'grpc', 'vm')).toEqual({
      transport: 'grpc',
      launch: { mode: 'sample' },
      entrypoint: 'checkout.jar'
    });
    expect(guideSetup('java_java_jar_zero_code', { ...app, example: false })).toEqual({
      entrypoint: 'services/orders.jar'
    });
    expect(guideSetup('generic_generic_sdk_preview', app)).toEqual({});
    expect(guideSetup('java_java_jar_zero_code', app, 'grpc', 'kubernetes').launch?.mode).toBe('kubernetes');
  });
  it('uses the selected, validated log path in read-only Linux checks', () => {
    const sample = collectorChecks('hertzbeat_file_logs', { ...base, logPath: '/var/log/shop/orders/*.log' });
    expect(sample).toContain('command -v netstat');
    expect(sample).toContain("test -w '/var/log/shop/orders'");
    expect(sample).toContain('OK (read only)');
    expect(sample).toContain('FAIL: netstat');
    expect(sample).toContain('FAIL: read /var/log/shop/orders');
    const single = collectorChecks('hertzbeat_file_logs', { ...base, logPath: '/var/log/real/orders.log' });
    expect(single).toContain("test -r '/var/log/real/orders.log'");
    expect(single).not.toContain('test -w');
    expect(collectorChecks('hertzbeat_file_logs', { ...base, logPath: "/var/log/a/x';echo bad" })).not.toContain('bad');
    expect(collectorChecks('java_java_jar_zero_code')).toBeUndefined();
  });
  it('retains only the chosen recipe inputs', () => {
    const values = { ...base, metricsUrl: 'http://127.0.0.1:8081/metrics', requestUrl: 'http://localhost/' };
    expect(guideSetup('hertzbeat_prometheus', values, 'http_protobuf')).toEqual({
      transport: 'http_protobuf',
      hybrid: { ...base, managerPort: 1158, intervalSeconds: 15, timeoutSeconds: 5, metricsUrl: values.metricsUrl }
    });
    expect(guideSetup('nodejs_express_zero_code', values, 'grpc')).toEqual({ entrypoint: 'app.js', transport: 'grpc' });
  });
});
