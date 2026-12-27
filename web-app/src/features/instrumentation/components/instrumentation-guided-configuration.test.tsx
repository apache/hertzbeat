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

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { InstrumentationConfigureStep } from './instrumentation-configure-step';

afterEach(cleanup);

describe('guided instrumentation configuration', () => {
  it('associates an invalid service name with its error and restores the hint after correction', async () => {
    const service = { name: 'bad service', namespace: '', environment: '' };
    const view = render(createConfigureStep({ service }));
    const name = screen.getByRole('textbox', { name: 'instrumentation.field.serviceName' });
    expect(name).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(name).toHaveAccessibleDescription('instrumentation.validation.resource'));
    expect(screen.getByText('instrumentation.field.nameHint')).toBeVisible();
    view.rerender(createConfigureStep({ service: { ...service, name: 'checkout' } }));
    await waitFor(() => expect(name).toHaveAccessibleDescription('instrumentation.field.nameHint'));
    expect(name).toHaveAttribute('aria-invalid', 'false');
  });

  it('keeps service identity as one focused step before destination selection', () => {
    const onNext = vi.fn();
    renderConfigure({ phase: 'service', onNext });

    expect(screen.getByRole('heading', { name: 'instrumentation.v2.guided.serviceTitle' })).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'instrumentation.field.serviceName' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'instrumentation.v2.destination' })).toBeNull();
    expect(screen.queryByLabelText('instrumentation.field.token')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.action.next' }));
    expect(onNext).toHaveBeenCalledOnce();
  });

  it.each([
    ['name', 'bad service', 'resource'],
    ['name', 'a'.repeat(129), 'resource'],
    ['environment', 'a?b', 'resource'],
    ['namespace', '-shop', 'resource'],
    ['serviceInstanceId', 'a"b', 'instance'],
    ['serviceInstanceId', 'a'.repeat(257), 'instance'],
    ['endpoint', 'https://example.test/path', 'endpoint'],
    ['endpoint', '//example.test/path', 'endpoint'],
    ['endpoint', '/orders?secret=example', 'endpoint'],
    ['endpoint', '/orders with spaces', 'endpoint'],
    ['endpoint', '/orders#fragment', 'endpoint']
  ])('explains an invalid %s before leaving the identity step', async (field, value, error) => {
    renderConfigure({
      phase: 'service',
      service: { name: 'checkout', namespace: '', environment: '', [field]: value }
    });
    if (['namespace', 'serviceInstanceId', 'endpoint'].includes(field)) {
      expect(screen.getByRole('button', { name: 'instrumentation.action.serviceAttributes' })).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    }
    await waitFor(() => expect(screen.getByText('instrumentation.validation.' + error)).toBeVisible());
    expect(screen.getByRole('button', { name: 'instrumentation.action.next' })).toBeDisabled();
  });

  it('omits the route filter for the default C++ project instrumentation and the standalone sample', () => {
    const cpp = { recipeId: 'cpp_sdk', environment: 'vm' };
    const view = render(createConfigureStep(cpp));
    expect(screen.getByLabelText('instrumentation.field.serviceInstanceId')).toBeVisible();
    expect(screen.queryByLabelText('instrumentation.field.endpoint')).toBeNull();
    view.rerender(createConfigureStep({ ...cpp, parameters: { launch: 'script' } }));
    expect(screen.getByLabelText('instrumentation.field.endpoint')).toBeVisible();
    view.rerender(createConfigureStep({ ...cpp, parameters: { launch: 'sample' } }));
    expect(screen.queryByLabelText('instrumentation.field.endpoint')).toBeNull();
    view.rerender(createConfigureStep({ recipeId: 'opentelemetry_telemetrygen' }));
    expect(screen.queryByLabelText('instrumentation.field.endpoint')).toBeNull();
  });

  it('explains how to identify the sending machine before choosing a Linux platform', () => {
    renderConfigure({ phase: 'service', platformOptions: ['linux_amd64', 'linux_arm64'] });
    const platform = screen.getByRole('radiogroup', { name: 'instrumentation.field.platform' });
    expect(platform).toHaveAccessibleDescription('instrumentation.field.senderArchitecture');
    expect(platform).toHaveAttribute('aria-required', 'true');
    expect(screen.getByRole('radio', { name: 'instrumentation.platform.linux_arm64' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'instrumentation.platform.linux_amd64' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'instrumentation.action.next' })).toBeDisabled();
  });

  it('skips a redundant platform question when no choice is available', () => {
    renderConfigure({ phase: 'service', platform: 'linux_arm64', platformOptions: ['linux_arm64'] });
    expect(screen.queryByText('instrumentation.platform.linux_arm64')).toBeNull();
    expect(screen.queryByText('instrumentation.field.senderArchitecture')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'instrumentation.field.platform' })).toBeNull();
    expect(screen.getByRole('button', { name: 'instrumentation.action.next' })).toBeEnabled();
  });

  it('accepts optional route parameters and an absent namespace and environment', () => {
    renderConfigure({
      phase: 'service',
      service: { name: 'orders', namespace: '', environment: '', endpoint: '/orders/{region?}/:id?' }
    });
    expect(screen.getByRole('button', { name: 'instrumentation.action.next' })).toBeEnabled();
  });

  it.each(['hertzbeat_prometheus', 'hertzbeat_file_logs', 'nginx'])(
    'checks %s names against the runtime source format',
    async recipeId => {
      const setup = (name: string) =>
        createConfigureStep({
          phase: 'service',
          recipeId,
          parameters: {
            identity: 'edge',
            managerHost: 'manager',
            metricsUrl: 'http://orders.local/metrics',
            logPath: '/var/log/orders/*.log'
          },
          service: { name, namespace: '', environment: '' }
        });
      const view = render(setup('checkout/one'));
      const next = screen.getByRole('button', { name: 'instrumentation.action.next' });
      expect(next).toBeDisabled();
      await waitFor(() => expect(screen.getByText('instrumentation.validation.managedSource')).toBeVisible());
      view.rerender(setup('a'.repeat(65)));
      expect(next).toBeDisabled();
      view.rerender(setup('a'.repeat(64)));
      expect(next).toBeEnabled();
    }
  );

  it('offers a generated host example without replacing a custom entrypoint or offering it in a container', () => {
    const onParameters = vi.fn();
    const host = {
      phase: 'service' as const,
      recipeId: 'java_java_jar_zero_code',
      environment: 'vm',
      onParameters,
      parameters: { entrypoint: 'build/orders.jar' }
    };
    const view = render(createConfigureStep(host));
    const sample = 'instrumentation.setup.example';
    const own = 'instrumentation.setup.existing';
    const entry = 'instrumentation.setup.label.entrypoint';
    expect(screen.getByLabelText(entry)).toHaveValue('build/orders.jar');
    expect(screen.getByLabelText('instrumentation.field.endpoint')).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: sample }));
    expect(onParameters).toHaveBeenCalledWith({ ...host.parameters, example: true });
    view.rerender(createConfigureStep({ ...host, parameters: { ...host.parameters, example: true } }));
    expect(screen.queryByLabelText(entry)).toBeNull();
    expect(screen.queryByLabelText('instrumentation.field.endpoint')).toBeNull();
    expect(screen.getByText('checkout.jar')).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: own }));
    expect(onParameters).toHaveBeenLastCalledWith({ ...host.parameters, example: false });
    view.rerender(createConfigureStep({ ...host, environment: 'docker' }));
    expect(screen.queryByRole('radio', { name: sample })).toBeNull();
    expect(screen.getByLabelText('instrumentation.field.endpoint')).toBeVisible();
    expect(screen.getByLabelText(entry)).toHaveValue('build/orders.jar');
  });

  it('shows the trigger for the actual file pattern and keeps valid defaults out of the way', () => {
    const setup = (path: string, managerPort = '1158') =>
      createConfigureStep({
        phase: 'service',
        recipeId: 'hertzbeat_file_logs',
        parameters: { managerPort, identity: 'edge', managerHost: 'hb.example', logPath: path }
      });
    const view = render(setup('/var/log/orders/*.log'));
    expect(screen.getByText('/var/log/orders/hertzbeat-sample.log')).toBeVisible();
    expect(screen.queryByLabelText('instrumentation.setup.label.managerPort')).toBeNull();
    fireEvent.click(screen.getByText('instrumentation.action.serviceAttributes'));
    expect(screen.queryByLabelText('instrumentation.field.endpoint')).toBeNull();
    view.rerender(setup('/var/log/orders/app.log'));
    expect(screen.queryByText('/var/log/orders/hertzbeat-sample.log')).toBeNull();
    expect(screen.getByText('instrumentation.setup.actualLog')).toBeVisible();
    view.rerender(setup('/var/log/orders/app.log', '65536'));
    expect(screen.getByLabelText('instrumentation.setup.label.managerPort')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'instrumentation.action.next' })).toBeDisabled();
  });

  it('requires operator input for scraping and rejects a timeout longer than the interval', () => {
    const base = { identity: 'edge', managerHost: 'manager', managerPort: '1158', intervalSeconds: '15' };
    const view = (metricsUrl: string, timeoutSeconds: string) =>
      createConfigureStep({
        phase: 'service',
        recipeId: 'hertzbeat_prometheus',
        parameters: { ...base, metricsUrl, timeoutSeconds }
      });
    const root = render(view('', '3'));
    const next = screen.getByRole('button', { name: 'instrumentation.action.next' });
    expect(next).toBeDisabled();
    root.rerender(view('https://someone:pass@orders.local/metrics', '3'));
    expect(next).toBeDisabled();
    root.rerender(view('http://orders.local/metrics', '16'));
    expect(screen.getByLabelText('instrumentation.setup.label.timeoutSeconds')).toHaveAttribute('aria-invalid', 'true');
    expect(next).toBeDisabled();
    root.rerender(view('http://orders.local/metrics', '3'));
    expect(next).toBeEnabled();
  });

  it('explains the actual scraped instance value beside the optional Prometheus filter', () => {
    renderConfigure({ phase: 'service', recipeId: 'hertzbeat_prometheus' });
    const more = screen.getByRole('button', { name: 'instrumentation.action.serviceAttributes' });
    expect(more).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);
    expect(
      screen.getByRole('textbox', { name: 'instrumentation.field.serviceInstanceId' })
    ).toHaveAccessibleDescription('instrumentation.field.prometheusInstance');
  });

  it.each([
    'hertzbeat_hybrid_collector',
    'hertzbeat_host_metrics',
    'hertzbeat_file_logs',
    'hertzbeat_prometheus',
    'nginx'
  ])('prevents an anonymous %s export without disabling authenticated receivers', recipeId => {
    const selected: ConfigureOverrides = {
      phase: 'destination',
      recipeId,
      profileId: 'external-none',
      token: '',
      requiresToken: false,
      profiles: {
        schemaVersion: 2,
        status: 'available',
        defaultProfileId: 'external-none',
        profiles: [
          {
            id: 'external-none',
            kind: 'external_otel_collector',
            availability: 'available',
            gateway: 'external',
            authentication: 'none',
            authorizationHeader: null,
            supportedTransports: ['http_protobuf'],
            endpoints: { http_protobuf: { url: 'http://127.0.0.1:4318', security: 'plaintext' } }
          }
        ]
      }
    };
    const view = renderConfigure(selected);
    const generate = () => screen.getByRole('button', { name: 'instrumentation.action.generateGuide' });
    for (const launch of ['fresh', 'merge'] as const) {
      view.rerender(createConfigureStep({ ...selected, parameters: { launch } }));
      expect(screen.getByText('instrumentation.v2.hybridAuthRequired')).toBeVisible();
      expect(generate()).toBeDisabled();
      expect(screen.queryByLabelText('instrumentation.field.token')).toBeNull();
      expect(screen.queryByText('http://127.0.0.1:4318')).toBeNull();
    }
    view.rerender(createConfigureStep({ phase: 'destination', recipeId }));
    expect(generate()).toBeEnabled();
    for (const external of ['swift_sdk', 'opentelemetry_collector', 'vector']) {
      view.rerender(createConfigureStep({ ...selected, recipeId: external }));
      expect(screen.queryByText('instrumentation.v2.hybridAuthRequired')).toBeNull();
      expect(screen.getByText('http://127.0.0.1:4318')).toBeVisible();
      expect(generate()).toBeEnabled();
    }
  });

  it('locks local Back and offers token recovery even when the guide fails', () => {
    const onPrevious = vi.fn(),
      onAcknowledgeToken = vi.fn();
    renderConfigure({
      phase: 'destination',
      token: 'issued-once',
      tokenAcknowledgementRequired: true,
      renderError: true,
      onPrevious,
      onAcknowledgeToken
    });
    const previous = screen.getByRole('button', { name: 'instrumentation.action.previous' });
    expect(previous).toBeDisabled();
    fireEvent.click(previous);
    expect(onPrevious).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'token.copy' })).toBeEnabled();
    expect(screen.queryByText('issued-once')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.token.acknowledge' }));
    expect(onAcknowledgeToken).toHaveBeenCalledOnce();
  });

  it('explains rejected manual tokens without putting the secret in feedback', async () => {
    renderConfigure({ phase: 'destination', token: 'wrong secret', canRender: false, canGenerateToken: false });
    await waitFor(() => expect(screen.getByText('instrumentation.validation.token')).toBeVisible());
    expect(screen.getByLabelText('instrumentation.field.token')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('wrong secret')).toBeNull();
    expect(screen.queryByText('instrumentation.token.readyTitle')).toBeNull();
  });

  it.each([
    'hertzbeat_hybrid_collector',
    'hertzbeat_host_metrics',
    'hertzbeat_prometheus',
    'hertzbeat_file_logs',
    'nginx',
    'opentelemetry_collector',
    'logstash',
    'fluent_bit',
    'fluentd',
    'syslog'
  ])('configures a forwarding destination for %s and keeps a registered downstream collector', recipeId => {
    renderConfigure({ phase: 'destination', recipeId });
    expect(screen.getByRole('heading', { name: 'instrumentation.v2.guided.forwardingTitle' })).toBeVisible();
    expect(screen.getByText('instrumentation.v2.guided.forwardingDescription')).toBeVisible();
    expect(screen.getByRole('button', { name: /instrumentation\.v2\.profileKind\.server/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /instrumentation\.v2\.profileKind\.hertzbeat_collector/ })).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: /instrumentation\.v2\.profileKind\.external_otel_collector/ })
    ).toBeNull();
  });

  it.each([
    ['grpc', '24317', '24318'],
    ['http_protobuf', '24318', '24317']
  ] as const)('confirms exactly the chosen %s endpoint before issuing a token', (transport, active, other) => {
    renderConfigure({ phase: 'destination', recipeId: 'java', transport });
    expect(screen.getByText('http://127.0.0.1:' + active)).toBeVisible();
    expect(screen.queryByText('http://127.0.0.1:' + other)).toBeNull();
  });

  it.each([
    ['http://127.0.0.1:4318', true],
    ['https://127.12.1.4/api/otlp', true],
    ['http://[::1]:4318', true],
    ['https://LOCALHOST.:4318', true],
    ['https://127.0.0.1.t.example:4318', false],
    ['https://receiver.example:4318', false]
  ] as const)('identifies which advertised destinations are local to the sender for %s', (url, local) => {
    renderConfigure({
      phase: 'destination',
      profileId: 'server',
      recipeId: 'java',
      profiles: {
        schemaVersion: 2,
        status: 'available',
        defaultProfileId: 'server',
        profiles: [
          {
            id: 'server',
            kind: 'server',
            availability: 'available',
            endpoints: { http_protobuf: { url, security: 'plaintext' } },
            supportedTransports: ['http_protobuf'],
            authentication: 'bearer_token',
            authorizationHeader: 'Authorization'
          }
        ]
      }
    });
    expect(screen.getByText('instrumentation.v2.guided.deliveryPending')).toBeVisible();
    expect(Boolean(screen.queryByText('instrumentation.v2.guided.loopback'))).toBe(local);
  });

  it('copies only a usable HTTP endpoint and shows how to recover when clipboard access is denied', async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValueOnce(undefined);
    vi.stubGlobal('navigator', Object.defineProperty(Object.create(navigator), 'clipboard', { value: { writeText } }));
    try {
      renderConfigure({ phase: 'destination', recipeId: 'hertzbeat_host_metrics' });
      expect(screen.queryByText('http://127.0.0.1:24317')).toBeNull();
      const copy = screen.getByRole('button', { name: 'instrumentation.v2.guided.copyEndpoint' });
      fireEvent.click(copy);
      expect(await screen.findByText('instrumentation.v2.guided.copyEndpointFailed')).toBeVisible();
      expect(screen.getByText('http://127.0.0.1:24318')).toBeVisible();
      fireEvent.click(copy);
      expect(await screen.findByText('instrumentation.v2.guided.endpointCopied')).toBeVisible();
      expect(screen.queryByText('instrumentation.v2.guided.copyEndpointFailed')).toBeNull();
      expect(writeText.mock.calls).toEqual([['http://127.0.0.1:24318'], ['http://127.0.0.1:24318']]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses compact route rows and moves endpoint detail into the selected-route summary', () => {
    const onProfile = vi.fn();
    renderConfigure({ phase: 'destination', onProfile });

    expect(screen.getByRole('heading', { name: 'instrumentation.v2.guided.destinationTitle' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'instrumentation.v2.destination' })).toBeVisible();
    expect(screen.getByRole('complementary', { name: 'instrumentation.v2.guided.currentIntake' })).toBeVisible();
    expect(screen.getAllByText('http://127.0.0.1:24318')).toHaveLength(1);
    expect(screen.queryByText('http://127.0.0.1:24317')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'instrumentation.v2.guided.copyEndpoint' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /instrumentation\.v2\.profileKind\./ })).toHaveLength(3);
    expect(screen.queryByText('instrumentation.v2.profileOwnership.hertzbeat_collector')).toBeNull();
    expect(screen.queryByText('instrumentation.v2.profileBoundary.hertzbeat_collector')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /instrumentation\.v2\.profileKind\.hertzbeat_collector/ }));
    expect(onProfile).not.toHaveBeenCalled();
  });

  it.each([
    'ruby_sdk',
    'rust_sdk',
    'elixir_sdk',
    'cpp_sdk',
    'swift_sdk',
    'hertzbeat_hybrid_collector',
    'hertzbeat_host_metrics',
    'hertzbeat_file_logs',
    'nginx',
    'hertzbeat_prometheus',
    'vector'
  ])('requires an HTTP destination for %s', recipeId => {
    const profileId = 'server';
    const view = renderConfigure({
      phase: 'destination',
      recipeId,
      profileId,
      profiles: {
        schemaVersion: 2,
        status: 'available',
        defaultProfileId: profileId,
        profiles: [
          {
            id: profileId,
            kind: 'server',
            availability: 'available',
            gateway: 'server',
            endpoints: { grpc: { url: 'https://example.test:4317', security: 'tls' } },
            supportedTransports: ['grpc'],
            authentication: 'bearer_token',
            authorizationHeader: 'Authorization'
          }
        ]
      }
    });
    const message = 'instrumentation.v2.httpRequired';
    expect(screen.getByText(message)).toBeVisible();
    expect(screen.getByRole('button', { name: 'instrumentation.action.generateGuide' })).toBeDisabled();
    view.rerender(createConfigureStep({ phase: 'destination', recipeId }));
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.getByRole('button', { name: 'instrumentation.action.generateGuide' })).toBeEnabled();
  });

  it.each(['hertzbeat_collector', 'external_otel_collector'] as const)('names the owner of the token for %s', kind => {
    renderConfigure({
      phase: 'destination',
      token: '',
      canRender: false,
      canGenerateToken: false,
      profileId: 'edge',
      profiles: {
        schemaVersion: 2,
        status: 'available',
        defaultProfileId: 'edge',
        profiles: [
          {
            id: 'edge',
            kind,
            availability: 'available',
            supportedTransports: ['http_protobuf'],
            endpoints: { http_protobuf: { url: 'https://edge.example.test', security: 'tls' } },
            authentication: 'bearer_token',
            authorizationHeader: 'Authorization',
            ...(kind === 'hertzbeat_collector'
              ? { gateway: 'collector' as const, collectorId: 'west' }
              : { gateway: 'external' as const })
          }
        ]
      }
    });
    expect(screen.getByText('instrumentation.token.' + kind + 'Description')).toBeVisible();
    expect(screen.getByLabelText('instrumentation.field.token')).toHaveAttribute('type', 'password');
    expect(screen.queryByRole('button', { name: 'instrumentation.token.create' })).toBeNull();
  });

  it('can replace a retained token without showing its value or changing the service', () => {
    const onToken = vi.fn();
    const props = { phase: 'destination' as const, token: 'retained-token', onToken };
    const view = renderConfigure(props);
    expect(screen.queryByLabelText('instrumentation.field.token')).toBeNull();
    expect(view.container.innerHTML).not.toContain(props.token);
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.token.change' }));
    expect(onToken).toHaveBeenCalledWith('');
    view.rerender(createConfigureStep({ ...props, token: '', canRender: false }));
    expect(screen.getByRole('button', { name: 'instrumentation.token.create' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'instrumentation.token.useExisting' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'instrumentation.action.generateGuide' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'instrumentation.token.change' })).toBeNull();
  });

  it('guides token creation before continuing and keeps existing-token entry secondary', () => {
    const onRender = vi.fn();
    const onOpenToken = vi.fn();
    const onToken = vi.fn();
    const view = renderConfigure({ phase: 'destination', token: '', canRender: false, onOpenToken, onRender, onToken });

    expect(screen.getByRole('heading', { name: 'instrumentation.v2.guided.destinationTitle' })).toBeVisible();
    expect(screen.queryByLabelText('instrumentation.field.token')).toBeNull();
    expect(screen.getByRole('region', { name: 'instrumentation.v2.destination' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'instrumentation.token.create' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'instrumentation.token.useExisting' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'instrumentation.action.generateGuide' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.token.create' }));
    expect(onOpenToken).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.token.useExisting' }));
    const tokenInput = screen.getByLabelText('instrumentation.field.token');
    fireEvent.change(tokenInput, { target: { value: 'existing-token' } });
    expect(onToken).toHaveBeenCalledWith('existing-token');

    view.unmount();
    renderConfigure({
      phase: 'destination',
      token: 'generated-token',
      canRender: true,
      tokenAcknowledgementRequired: true,
      onRender
    });
    expect(screen.queryByLabelText('instrumentation.field.token')).toBeNull();
    expect(screen.getByText('instrumentation.token.readyTitle')).toBeVisible();
    expect(
      screen.getByRole('button', { name: /instrumentation\.v2\.profileKind\.hertzbeat_collector/ })
    ).toBeDisabled();
    for (const choice of screen.getAllByRole('radio')) expect(choice).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'instrumentation.token.create' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'instrumentation.token.useExisting' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'instrumentation.token.change' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.action.generateGuide' }));
    expect(onRender).toHaveBeenCalledOnce();
  });
});

type ConfigureOverrides = Partial<React.ComponentProps<typeof InstrumentationConfigureStep>>;

function renderConfigure(overrides: ConfigureOverrides) {
  return render(createConfigureStep(overrides));
}

function createConfigureStep(overrides: ConfigureOverrides) {
  const props: React.ComponentProps<typeof InstrumentationConfigureStep> = {
    phase: 'service',
    profiles: {
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'collector:hybrid-local-0812',
      profiles: [
        {
          id: 'server',
          kind: 'server',
          availability: 'unavailable',
          supportedTransports: [],
          endpoints: {},
          authorizationHeader: null,
          errorCode: 'intake_profile_not_advertised'
        },
        {
          id: 'collector:hybrid-local-0812',
          kind: 'hertzbeat_collector',
          availability: 'available',
          supportedTransports: ['http_protobuf', 'grpc'],
          endpoints: {
            http_protobuf: { url: 'http://127.0.0.1:24318', security: 'plaintext' },
            grpc: { url: 'http://127.0.0.1:24317', security: 'plaintext' }
          },
          authentication: 'bearer_token',
          authorizationHeader: 'Authorization',
          collectorId: 'hybrid-local-0812'
        },
        {
          id: 'collector:stale',
          kind: 'hertzbeat_collector',
          availability: 'unavailable',
          supportedTransports: [],
          endpoints: {},
          authorizationHeader: null,
          errorCode: 'intake_profile_not_advertised'
        }
      ]
    },
    profileId: 'collector:hybrid-local-0812',
    service: { name: 'checkout', namespace: 'default', environment: 'production' },
    platformOptions: [],
    canRender: true,
    rendering: false,
    renderError: false,
    token: 'test-token-value',
    tokenGenerating: false,
    tokenError: false,
    tokenAcknowledgementRequired: false,
    requiresToken: true,
    canGenerateToken: true,
    onParameters: vi.fn(),
    onTransport: vi.fn(),
    onProfile: vi.fn(),
    onService: vi.fn(),
    onPlatform: vi.fn(),
    onToken: vi.fn(),
    onRender: vi.fn(),
    onPrevious: vi.fn(),
    onNext: vi.fn(),
    onOpenToken: vi.fn(),
    onCloseToken: vi.fn(),
    onTokenDraft: vi.fn(),
    onGenerateToken: vi.fn(),
    onAcknowledgeToken: vi.fn(),
    ...overrides
  };
  return <InstrumentationConfigureStep {...props} />;
}
