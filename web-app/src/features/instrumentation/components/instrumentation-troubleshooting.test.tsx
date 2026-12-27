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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { guideSections, instructionKey } from '../model/instrumentation-instructions';
import { launchAdvice, type LaunchMode } from '../model/instrumentation-launch';
import type { RenderResponse } from '../model/instrumentation-v2-contract';
import { TransportChoice } from './instrumentation-configuration-fields';
import { GuideRequirements } from './instrumentation-guide-requirements';
import { GenerateTraffic } from './instrumentation-traffic';
import { InstrumentationTroubleshooting } from './instrumentation-troubleshooting';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

function fixture(recipeId: string, isCollector = false): RenderResponse {
  return {
    schemaVersion: 2,
    recipeId,
    sourceKind: isCollector ? 'existing_opentelemetry' : 'application',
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
    service: { name: 'checkout', namespace: 'shop', environment: 'test' },
    signals: { metrics: 'unsupported', logs: 'supported', traces: 'unsupported' },
    components: [],
    secretPlaceholders: {},
    blocks: []
  };
}

function diagnose(recipeId: string, mode: LaunchMode, isCollector = false) {
  const guide = fixture(recipeId, isCollector);
  const launch = launchAdvice(recipeId, instructionKey(guide), { launch: mode }, 'vm');
  const view = render(<InstrumentationTroubleshooting guide={guide} error={false} launch={launch} />);
  fireEvent.click(screen.getByRole('button', { name: 'instrumentation.help.title' }));
  return view.container;
}

it('keeps the local probe prerequisites alongside the Hybrid merge instructions', () => {
  const guide = fixture('hertzbeat_hybrid_collector', true);
  const { rerender } = render(<GuideRequirements guide={guide} parameters={{ launch: 'merge' }} token="" />);
  expect(screen.getByText('instrumentation.launch.merge.hybrid')).toBeVisible();
  expect(screen.getByText('instrumentation.instructions.prepare.hybrid')).toBeVisible();
  const file = fixture('hertzbeat_file_logs', true);
  rerender(<GuideRequirements guide={file} parameters={{ launch: 'merge' }} token="" />);
  expect(screen.queryByText('instrumentation.instructions.prepare.hybrid')).toBeNull();
});

it('groups the merged OTLP probe as a verification tool and keeps quick start separate', () => {
  const guide = fixture('hertzbeat_hybrid_collector', true);
  guide.blocks = ['merge_source', 'install_telemetrygen', 'probe_http'].map(id => ({
    id,
    type: id === 'install_telemetrygen' ? 'download' : 'code',
    titleKey: 'instrumentation.v2.block.' + id,
    executionLocationKey: 'instrumentation.location.local_sender',
    content: id,
    placeholders: []
  }));
  expect(guideSections(guide, { launch: 'merge' }, false).navigation).toEqual(['configure', 'trafficTool', 'send']);
  const quick = { ...guide, recipeId: 'opentelemetry_telemetrygen', blocks: guide.blocks.slice(1, 2) };
  expect(guideSections(quick, undefined, false).navigation).toEqual(['install', 'send']);
});

it.each(['namespace', 'environment'] as const)('explains a blank %s during Hybrid merge preflight only', field => {
  const guide = fixture('hertzbeat_file_logs', true);
  const blank = { ...guide, service: { ...guide.service, [field]: '' } };
  const note = 'instrumentation.instructions.mergeScope';
  const { container, rerender } = render(<GuideRequirements guide={blank} parameters={{ launch: 'merge' }} token="" />);
  expect(container.querySelector('[data-preflight]')).toHaveTextContent(note);
  expect(screen.getByText(note)).toBeVisible();
  rerender(<GuideRequirements guide={guide} parameters={{ launch: 'merge' }} token="" />);
  expect(screen.queryByText(note)).toBeNull();
  rerender(<GuideRequirements guide={blank} parameters={{ launch: 'fresh' }} token="" />);
  expect(screen.queryByText(note)).toBeNull();
});

it.each([
  ['java_spring_boot_zero_code', 'script', 'ownJava'],
  ['java_java_jar_zero_code', 'jboss', 'ownJava'],
  ['nodejs_nodejs_zero_code', 'npm', 'ownNode'],
  ['nodejs_express_zero_code', 'pm2', 'ownNode'],
  ['python_django_zero_code', 'script', 'ownPython'],
  ['python_flask_zero_code', 'gunicorn', 'ownPython'],
  ['php_php_generic_zero_code', 'fpm', 'ownPhp'],
  ['php_laravel_zero_code', 'apache', 'ownPhp'],
  ['dotnet_aspnet_core_zero_code', 'systemd', 'ownDotnet'],
  ['generic_generic_sdk_preview', 'script', 'prepare.generic']
] as const)('shows %s host prerequisites alongside %s startup advice', (recipe, launch, key) => {
  render(<GuideRequirements guide={fixture(recipe)} parameters={{ launch }} environment="vm" token="" />);
  expect(screen.getByText('instrumentation.instructions.' + key)).toBeVisible();
  const advice = launchAdvice(recipe, instructionKey(fixture(recipe)), { launch }, 'vm')!;
  expect(screen.getByText('instrumentation.launch.' + advice.intro)).toBeVisible();
});

it.each([
  ['java_spring_boot_zero_code', 'javaImage'],
  ['nodejs_nodejs_zero_code', 'nodeImage'],
  ['python_django_zero_code', 'pythonImage'],
  ['php_laravel_zero_code', 'phpImage'],
  ['dotnet_aspnet_core_zero_code', 'dotnetImage']
] as const)('separates image build prerequisites from an existing Kubernetes deployment for %s', (recipe, key) => {
  const guide = fixture(recipe);
  const { rerender } = render(<GuideRequirements guide={guide} environment="docker" token="" />);
  expect(screen.getByText('instrumentation.launch.' + key)).toBeVisible();
  rerender(<GuideRequirements guide={guide} environment="kubernetes" token="" />);
  expect(screen.queryByText('instrumentation.launch.' + key)).not.toBeInTheDocument();
  expect(screen.getByText('instrumentation.instructions.pod')).toBeVisible();
});

it.each(['php_php_generic_zero_code', 'php_laravel_zero_code'])(
  'shows the PHP 8.6 incompatibility only for gRPC in selection and preparation (%s)',
  recipeId => {
    const guide = fixture(recipeId);
    const profile = guide.intakeProfile;
    profile.supportedTransports.push('grpc');
    profile.endpoints.grpc = { url: 'https://example.test:4317', security: 'tls' };
    const onTransport = vi.fn();
    const choice = (transport: 'grpc' | 'http_protobuf') => (
      <TransportChoice
        recipeId={recipeId}
        profiles={{ schemaVersion: 2, status: 'available', profiles: [profile] }}
        profileId={profile.id}
        locked={false}
        transport={transport}
        onTransport={onTransport}
      />
    );
    const warning = 'instrumentation.launch.phpGrpc';
    const { rerender } = render(choice('http_protobuf'));
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'instrumentation.v2.transport.grpc' }));
    expect(onTransport).toHaveBeenCalledWith('grpc');
    rerender(choice('grpc'));
    expect(screen.getByText(warning)).toBeVisible();
    for (const environment of ['vm', 'docker']) {
      rerender(<GuideRequirements guide={guide} environment={environment} transport="grpc" token="" />);
      expect(screen.getByText(warning)).toBeVisible();
      rerender(<GuideRequirements guide={guide} environment={environment} transport="http_protobuf" token="" />);
      expect(screen.queryByText(warning)).not.toBeInTheDocument();
    }
  }
);

it('limits the in-container Django development server instructions to the generated image', () => {
  const guide = fixture('python_django_zero_code');
  const { rerender } = render(<GuideRequirements guide={guide} environment="docker" token="" />);
  expect(screen.getByText('instrumentation.launch.djangoImage')).toBeVisible();
  for (const environment of ['vm', 'kubernetes']) {
    rerender(<GuideRequirements guide={guide} environment={environment} token="" />);
    expect(screen.queryByText('instrumentation.launch.djangoImage')).not.toBeInTheDocument();
    expect(screen.getByText('instrumentation.launch.django')).toBeVisible();
  }
  rerender(<GuideRequirements guide={fixture('python_flask_zero_code')} environment="docker" token="" />);
  expect(screen.queryByText('instrumentation.launch.djangoImage')).not.toBeInTheDocument();
});

it.each(['php_php_generic_zero_code', 'php_laravel_zero_code'])(
  'does not show CLI steps for an FPM service (%s)',
  id => {
    const guide = fixture(id);
    const { rerender } = render(<GuideRequirements guide={guide} environment="vm" token="" />);
    expect(screen.getByText('instrumentation.instructions.phpCli')).toBeVisible();
    rerender(<GuideRequirements guide={guide} environment="vm" parameters={{ launch: 'fpm' }} token="" />);
    expect(screen.queryByText('instrumentation.instructions.phpCli')).not.toBeInTheDocument();
  }
);

it.each(['integrate', 'script', 'systemd'] as const)('diagnoses the deployed C++ binary for %s', mode => {
  const panel = diagnose('cpp_sdk', mode);
  expect(panel.querySelector('[data-source-check="cpp"]')).toHaveTextContent('instrumentation.help.source.cppProject');
  expect(screen.getByText('instrumentation.launch.check.' + mode)).toBeVisible();
});

it('keeps sample binary checks in the standalone C++ guide', () => {
  diagnose('cpp_sdk', 'sample');
  expect(screen.getByText('instrumentation.help.source.cpp')).toBeVisible();
});

it.each(['tomcat', 'jboss'] as const)('points to the selected %s startup settings', mode => {
  diagnose('java_spring_boot_zero_code', mode);
  expect(screen.getByText('instrumentation.launch.check.' + mode)).toBeVisible();
  expect(screen.queryByText('instrumentation.launch.check.script')).not.toBeInTheDocument();
});

it.each(['fpm', 'apache'] as const)('diagnoses the PHP process serving web requests for %s', mode => {
  diagnose('php_php_generic_zero_code', mode);
  expect(screen.getByText('instrumentation.help.source.phpWeb')).toBeVisible();
  expect(screen.getByText('instrumentation.launch.check.systemd')).toBeVisible();
});

it.each([
  ['vector', 'vector'],
  ['fluent_bit', 'fluentBit'],
  ['fluentd', 'fluentd'],
  ['syslog', 'syslog'],
  ['opentelemetry_collector', 'collector']
])('checks the existing %s input without assuming the sample file or receiver', (id, key) => {
  const panel = diagnose(id, 'merge', true);
  expect(panel.querySelector('[data-source-check="' + key + '"]')).toHaveTextContent(
    'instrumentation.help.source.' + key + 'Merge'
  );
  expect(panel.querySelector('[data-check-signal="logs"]')).toHaveTextContent('instrumentation.help.signal.logs');
  expect(screen.queryByText('instrumentation.help.signal.fileLogs')).not.toBeInTheDocument();
});

it.each([
  ['vector', 'fresh'],
  ['fluent_bit', 'fresh'],
  ['fluentd', 'fresh'],
  ['nginx', 'merge'],
  ['hertzbeat_file_logs', 'merge']
] as const)('keeps file-specific checks for %s in %s mode', (id, mode) => {
  const panel = diagnose(id, mode, true);
  expect(panel.querySelector('[data-check-signal="logs"]')).toHaveTextContent('instrumentation.help.signal.fileLogs');
});

it.each([
  ['hertzbeat_file_logs', 'fresh', false],
  ['hertzbeat_file_logs', 'fresh', true],
  ['hertzbeat_file_logs', 'merge', true],
  ['nginx', 'fresh', false],
  ['nginx', 'merge', false]
] as const)('checks the %s receiver before sending (%s, application logs=%s)', (recipe, launch, applicationLog) => {
  const props = { guide: fixture(recipe, true), parameters: { launch }, sample: false, applicationLog };
  const view = render(<GenerateTraffic {...props} onBegin={vi.fn()} />);
  const check = () => view.container.querySelector('[data-log-readiness]');
  expect(check()).toHaveTextContent('instrumentation.instructions.logCheckpoint');
  expect(check()?.querySelector('code')).toHaveTextContent(
    "stat -c '%y' -- 'data/otel-runtime/receiver_filelog_checkout'"
  );
  const begin = screen.getByRole('button', { name: 'instrumentation.instructions.begin' });
  expect(check()?.compareDocumentPosition(begin)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  view.rerender(<GenerateTraffic {...props} active />);
  expect(check()).toHaveTextContent('instrumentation.instructions.logWatch');
  expect(check()).toHaveTextContent(
    recipe === 'nginx' ? 'instrumentation.instructions.nginxRetry' : 'instrumentation.instructions.logRetry'
  );
  view.rerender(<GenerateTraffic {...props} guide={fixture('vector', true)} />);
  expect(check()).toBeNull();
});

it('copies the visible checkpoint command and clears its confirmation on a service change', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.defineProperty(Object.create(navigator), 'clipboard', { value: { writeText } }));
  try {
    const guide = fixture('nginx', true);
    const next = { ...guide, service: { ...guide.service, name: 'new.access' } };
    const { container, rerender } = render(<GenerateTraffic guide={guide} sample={false} applicationLog={false} />);
    const copy = () => screen.getByRole('button', { name: 'instrumentation.instructions.copyLogCheck' });
    fireEvent.click(copy());
    expect(await screen.findByText('instrumentation.instructions.copied')).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(container.querySelector('[data-log-readiness] code')?.textContent);
    rerender(<GenerateTraffic guide={next} sample={false} applicationLog={false} />);
    expect(copy()).toBeVisible();
    expect(container.querySelector('[data-log-readiness] code')).toHaveTextContent('receiver_filelog_new.access');
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([false, true])('shows the exact upstream application scope for Contrib (merge=%s)', merge => {
  const guide = fixture('opentelemetry_collector', true);
  guide.service.serviceInstanceId = 'worker-2';
  const params = merge ? { launch: 'merge' as const } : {};
  const view = render(<GenerateTraffic guide={guide} parameters={params} sample={false} applicationLog={false} />);
  const scope = () => view.container.querySelector('[data-upstream-scope]');
  expect(scope()).toHaveTextContent('service.name=checkout');
  expect(scope()).toHaveTextContent('service.namespace=shop');
  expect(scope()).toHaveTextContent('deployment.environment.name=test');
  expect(scope()).toHaveTextContent('service.instance.id=worker-2');
  guide.service = { name: 'orders', namespace: '', environment: '' };
  view.rerender(<GenerateTraffic guide={guide} parameters={params} sample={false} applicationLog={false} />);
  expect(scope()).toHaveTextContent('service.name=orders');
  expect(scope()).not.toHaveTextContent('worker-2');
  expect(scope()).not.toHaveTextContent('namespace=shop');
  expect(scope()).toHaveTextContent('instrumentation.instructions.absentAttribute');
  view.rerender(<GenerateTraffic guide={fixture('cpp_sdk')} sample={false} applicationLog={false} />);
  expect(scope()).toBeNull();
});
