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

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { applicationRoutePaths, buildMonitorCreatePath, monitorRoutePaths } from '@/shared/navigation/app-paths';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key
  })
}));
vi.mock('./instrumentation-i18n', async importOriginal => ({
  ...(await importOriginal<typeof import('./instrumentation-i18n')>()),
  translateBackend: (_t: unknown, key: string) => key
}));
const notifications = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn() }));
vi.mock('antd', async importOriginal => {
  const actual = await importOriginal<typeof import('antd')>();
  return { ...actual, App: { useApp: () => ({ message: notifications }) } };
});

import { answerApplicationQuestion, selectSource } from '../model/instrumentation-flow';
import { InstrumentationConfigureStep } from './instrumentation-configure-step';
import { InstrumentationGuideBlocks } from './instrumentation-guide-blocks';
import { StepNote } from './instrumentation-guide-note';
import { InstrumentationGuideWorkspace } from './instrumentation-guide-workspace';
import { InstrumentationSourceStep } from './instrumentation-source-step';
import destinationCss from './instrumentation-destination-selector.module.css?raw';
import guideCss from './instrumentation-guide.module.css?raw';
import questionCss from './instrumentation-question.module.css?raw';
import shellCss from './instrumentation-shell.module.css?raw';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('instrumentation v2 interaction', () => {
  it('offers each Hybrid task once and keeps the external syslog receiver separate', () => {
    const hybrid = [
      'hertzbeat_hybrid_collector',
      'hertzbeat_host_metrics',
      'hertzbeat_prometheus',
      'hertzbeat_file_logs',
      'nginx'
    ];
    const sources = [...hybrid, 'syslog', 'ruby', 'vector'].map(id => ({
      ...catalog.sources[3]!,
      id,
      labelKey: 'instrumentation.v2.directory.source.' + id,
      descriptionKey: 'instrumentation.v2.directory.source.' + id + '_description',
      support: 'supported' as const,
      groupIds: ['logs'],
      recipeIds: [id]
    }));
    const onSource = vi.fn();
    const view = render(
      <InstrumentationSourceStep catalog={{ ...catalog, sources }} onSource={onSource} onApplicationAnswer={vi.fn()} />
    );
    const group = screen.getByRole('region', {
      name: 'instrumentation.v2.directory.source.hertzbeat_hybrid_collector'
    });
    expect(within(group).getAllByRole('button')).toHaveLength(5);
    for (const id of hybrid) {
      const [button] = view.container.querySelectorAll<HTMLButtonElement>('[data-source-id="' + id + '"]');
      expect(group).toContainElement(button!);
      fireEvent.click(button!);
      expect(onSource).toHaveBeenLastCalledWith(id);
    }
    expect(view.container.querySelectorAll('[data-source-id]')).toHaveLength(sources.length);
    expect(view.container).not.toHaveTextContent(/arm64/i);
    const syslog = screen.getByRole('button', { name: 'instrumentation.v2.directory.source.syslog' });
    expect(group).not.toContainElement(syslog);
    expect(syslog).toHaveTextContent('Contrib');
    expect(syslog).toHaveAccessibleDescription(/instrumentation.v2.directory.source.syslog_description/);
    const search = screen.getByRole('searchbox');
    for (const term of ['Hybrid', 'HertzBeat Hybrid Collector']) {
      fireEvent.change(search, { target: { value: term } });
      expect(view.container.querySelectorAll('[data-source-id]')).toHaveLength(5);
    }
    fireEvent.change(search, { target: { value: 'filelog' } });
    expect(view.container.querySelectorAll('[data-source-id]')).toHaveLength(1);
    expect(view.container.querySelector('[data-source-id="hertzbeat_file_logs"]')).toBeVisible();
    fireEvent.change(search, { target: { value: 'Contrib' } });
    expect(view.container.querySelectorAll('[data-source-id]')).toHaveLength(1);
    expect(view.container.querySelector('[data-source-id="syslog"]')).toBeVisible();
  });

  it.each([true, false])('keeps the Agentless alternative within the monitor capability (%s)', canCreateMonitor => {
    const target = canCreateMonitor
      ? buildMonitorCreatePath({ returnTo: applicationRoutePaths.instrumentation })
      : monitorRoutePaths.list;
    render(
      <MemoryRouter>
        <InstrumentationSourceStep
          catalog={catalog}
          agentlessTarget={target}
          canCreateMonitor={canCreateMonitor}
          onSource={vi.fn()}
          onApplicationAnswer={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(screen.getByText('instrumentation.v2.directory.agentlessBoundary')).toBeVisible();
    expect(
      screen.getByRole('link', { name: canCreateMonitor ? 'monitor.editor.newTitle' : 'dashboard.openMonitors' })
    ).toHaveAttribute('href', target);
  });

  it('searches grouped backend sources, shows category counts, and blocks unsupported entries', () => {
    const onSource = vi.fn();
    const onApplicationAnswer = vi.fn();
    const view = render(
      <InstrumentationSourceStep catalog={catalog} onSource={onSource} onApplicationAnswer={onApplicationAnswer} />
    );
    expect(screen.getByRole('searchbox')).toBeVisible();
    const allSources = screen.getByRole('button', { name: /instrumentation\.v2\.directory\.all.*3/ });
    expect(allSources).toBeVisible();
    expect(allSources).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: /^instrumentation\.v2\.directory\.source\.quick_start/ })).toBeVisible();
    const javaSource = screen.getByRole('button', { name: /^instrumentation\.v2\.directory\.source\.java/ });
    expect(javaSource).toBeVisible();
    expect(javaSource).toHaveAttribute('aria-label', 'instrumentation.v2.directory.source.java');
    const preview = javaSource.querySelector('[data-preview-scope="logs"]');
    expect(preview).toBeVisible();
    expect(preview).toHaveTextContent('instrumentation.signal.logs · instrumentation.capability.preview');
    expect(javaSource.querySelector('[data-preview-scope="traces"]')).toBeNull();
    expect(
      within(screen.getByRole('region', { name: 'instrumentation.v2.directory.commonPaths' })).getByRole('button', {
        name: 'instrumentation.v2.directory.source.java'
      })
    ).toBe(javaSource);
    expect(within(javaSource).getByText('instrumentation.v2.directory.source.java').tagName).toBe('SPAN');
    expect(screen.getByRole('button', { name: /^instrumentation\.v2\.directory\.source\.logstash/ })).toBeVisible();
    expect(shellCss).toMatch(/\.sourceGrid\s*\{[^}]*display:\s*grid/);
    expect(shellCss).toMatch(/\.sourceTile:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--hb-focus-ring\)/);
    expect(within(javaSource).getByRole('presentation', { hidden: true })).toHaveAttribute('src');
    expect(within(javaSource).getByText('Spring Boot · JAR')).toBeVisible();
    const assistiveDescription = javaSource;
    expect(within(assistiveDescription).getByText(/^instrumentation\.signal\.metrics/)).toBeInTheDocument();
    expect(javaSource.querySelector('[data-support]')).toBeNull();
    expect(shellCss).toMatch(
      /\.sourceAssistiveText\s*\{[^}]*position:\s*absolute[^}]*clip:\s*rect\(0,\s*0,\s*0,\s*0\)/
    );
    expect(
      screen.getByRole('button', { name: /instrumentation\.v2\.directory\.group\.applications.*2/ })
    ).toBeVisible();
    const logsCategory = screen.getByRole('button', { name: /instrumentation\.v2\.directory\.group\.logs.*1/ });
    fireEvent.click(logsCategory);
    expect(logsCategory).toHaveAttribute('aria-current', 'true');
    expect(allSources).not.toHaveAttribute('aria-current');
    expect(screen.queryByRole('button', { name: /^instrumentation\.v2\.directory\.source\.fluent_bit/ })).toBeNull();
    expect(view.container.querySelector('details')).toBeNull();
    expect(screen.queryByText('instrumentation.v2.directory.source.fluent_bit')).toBeNull();
    expect(screen.queryByRole('button', { name: /^instrumentation\.v2\.directory\.source\.quick_start/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^instrumentation\.v2\.directory\.source\.java/ })).toBeNull();
    view.rerender(
      <InstrumentationSourceStep
        key="after-reset"
        catalog={catalog}
        onSource={onSource}
        onApplicationAnswer={onApplicationAnswer}
      />
    );
    expect(screen.getByRole('button', { name: /^instrumentation\.v2\.directory\.source\.quick_start/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /^instrumentation\.v2\.directory\.source\.java/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /instrumentation\.v2\.directory\.group\.logs.*1/ }));
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Spring Boot' } });
    expect(screen.getByText('instrumentation.v2.directory.noAvailableMatches')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /instrumentation\.v2\.directory\.all/ }));
    expect(screen.getByRole('searchbox')).toHaveValue('Spring Boot');
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.v2.directory.source.java' }));
    expect(onSource).toHaveBeenCalledWith('java');
    onSource.mockClear();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'logstash' } });
    expect(screen.getByRole('button', { name: /instrumentation\.v2\.directory\.all.*3/ })).toHaveAttribute(
      'aria-current',
      'true'
    );
    fireEvent.click(screen.getByRole('button', { name: /instrumentation\.v2\.directory\.group\.logs.*1/ }));
    expect(screen.getByRole('searchbox')).toHaveValue('logstash');
    expect(screen.getAllByRole('button', { name: /^instrumentation\.v2\.directory\.source\.logstash/ })).toHaveLength(
      1
    );
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'SpringBoot' } });
    expect(screen.queryByRole('button', { name: 'instrumentation.v2.directory.source.java' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /instrumentation\.v2\.directory\.all/ }));
    expect(screen.getByRole('button', { name: /^instrumentation\.v2\.directory\.source\.java/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^instrumentation\.v2\.directory\.source\.quick_start/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^instrumentation\.v2\.directory\.source\.java/ }));
    expect(onSource).toHaveBeenCalledWith('java');
    view.rerender(
      <InstrumentationSourceStep
        catalog={catalog}
        draft={selectSource(catalog, 'java')}
        onSource={onSource}
        onApplicationAnswer={onApplicationAnswer}
      />
    );
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('button', { name: 'spring_boot' })).toBeVisible();
    expect(screen.queryByText('instrumentation.v2.recipeLabel')).not.toBeInTheDocument();
  });

  it('provides a usable localized application question sequence', () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    render(<ApplicationQuestionHarness />);
    const framework = screen.getByRole('button', { name: 'spring_boot' });
    expect(screen.getByText('instrumentation.question.framework')).toBeVisible();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(questionCss).toMatch(/\.questionGrid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill/);
    expect(framework).toBeEnabled();
    expect(scrollIntoView).not.toHaveBeenCalled();
    fireEvent.click(framework);
    expect(framework).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('instrumentation.question.framework')).toBeVisible();
    expect(screen.queryByText('instrumentation.field.method')).toBeNull();
    expect(screen.getByText('instrumentation.question.environment')).toBeVisible();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'docker' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'docker' }));
    expect(screen.getByRole('button', { name: 'docker' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/java · spring_boot · zero_code/)).toBeVisible();
  });

  it('does not promote a common source when backend support changes to preview', () => {
    render(
      <InstrumentationSourceStep
        catalog={{
          ...catalog,
          sources: catalog.sources.map(source =>
            source.id === 'java' ? { ...source, support: 'preview' as const } : source
          )
        }}
        onSource={vi.fn()}
        onApplicationAnswer={vi.fn()}
      />
    );
    const common = screen.getByRole('region', { name: 'instrumentation.v2.directory.commonPaths' });
    expect(
      within(common).getByRole('button', { name: 'instrumentation.v2.directory.source.quick_start' })
    ).toBeVisible();
    expect(within(common).queryByRole('button', { name: 'instrumentation.v2.directory.source.java' })).toBeNull();
    expect(
      within(screen.getByRole('button', { name: 'instrumentation.v2.directory.source.java' })).getByText(
        'instrumentation.capability.preview'
      )
    ).toBeVisible();
  });

  it('explains all three telemetry routes and keeps missing destinations visible without inventing endpoints', async () => {
    const availableProfiles = {
      schemaVersion: 2 as const,
      status: 'available' as const,
      defaultProfileId: 'server-default',
      profiles: [
        guide.intakeProfile,
        {
          id: 'hybrid-edge',
          kind: 'hertzbeat_collector' as const,
          availability: 'unavailable' as const,
          supportedTransports: [],
          endpoints: {},
          authorizationHeader: null,
          errorCode: 'intake_profile_unavailable'
        }
      ]
    };
    const props = {
      phase: 'destination' as const,
      profileId: '',
      service: {
        name: '',
        namespace: '',
        environment: 'default',
        serviceInstanceId: '',
        endpoint: ''
      },
      platformOptions: [],
      canRender: false,
      rendering: false,
      renderError: false,
      token: '',
      tokenDraft: undefined,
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
      onAcknowledgeToken: vi.fn()
    };
    const view = render(<InstrumentationConfigureStep profiles={availableProfiles} {...props} />);
    expect(screen.getByRole('heading', { name: 'instrumentation.v2.guided.destinationTitle', level: 2 })).toBeVisible();
    expect(screen.getByRole('region', { name: 'instrumentation.v2.destination' })).toBeVisible();
    expect(screen.getByText('instrumentation.v2.guided.destinationDescription')).toBeVisible();
    expect(screen.getByText('instrumentation.v2.profileRoute.server')).toBeVisible();
    expect(screen.getByText('instrumentation.v2.profileRoute.hertzbeat_collector')).toBeVisible();
    expect(screen.getByText('instrumentation.v2.profileRoute.external_otel_collector')).toBeVisible();
    expect(screen.getByText('instrumentation.v2.profilePurpose.server')).toBeVisible();
    expect(screen.queryByText('instrumentation.v2.profilePurpose.hertzbeat_collector')).toBeNull();
    expect(screen.queryByText('instrumentation.v2.profilePurpose.external_otel_collector')).toBeNull();
    expect(screen.queryByText('instrumentation.v2.profileBoundary.server')).toBeNull();
    expect(screen.queryByText('instrumentation.v2.profileBoundary.hertzbeat_collector')).toBeNull();
    expect(screen.queryByText('instrumentation.v2.profileBoundary.external_otel_collector')).toBeNull();
    expect(destinationCss).toMatch(/\.destinationList\s*\{[^}]*display:\s*grid/);
    expect(destinationCss).toMatch(
      /\.destinationAvailability\s*\{[^}]*grid-column:\s*2[^}]*grid-row:\s*1[^}]*justify-self:\s*end/
    );
    expect(
      screen.getByRole('button', { name: 'instrumentation.action.generateGuide' }).closest('footer')
    ).toHaveAttribute('data-hb-operational-form-actions');
    view.rerender(<InstrumentationConfigureStep profiles={availableProfiles} {...props} phase="service" />);
    const serviceName = screen.getByRole('textbox', { name: 'instrumentation.field.serviceName' });
    const serviceEnvironment = screen.getByRole('textbox', {
      name: 'instrumentation.field.serviceEnvironment'
    });
    expect(serviceName).toBeVisible();
    expect(serviceEnvironment).toBeVisible();
    fireEvent.change(serviceName, { target: { value: 'checkout' } });
    fireEvent.change(serviceEnvironment, { target: { value: 'production' } });
    expect(screen.queryByRole('textbox', { name: 'instrumentation.field.serviceNamespace' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('instrumentation.action.serviceAttributes'));
    const namespace = screen.getByRole('textbox', { name: 'instrumentation.field.serviceNamespace' });
    const instance = screen.getByRole('textbox', { name: 'instrumentation.field.serviceInstanceId' });
    const endpoint = screen.getByRole('textbox', { name: 'instrumentation.field.endpoint' });
    await waitFor(() => expect(namespace).toBeVisible());
    expect(instance).toBeVisible();
    expect(endpoint).toBeVisible();
    fireEvent.change(namespace, { target: { value: 'payments' } });
    fireEvent.change(instance, { target: { value: 'checkout-7d9' } });
    fireEvent.change(endpoint, { target: { value: '/checkout' } });
    expect(props.onService).toHaveBeenNthCalledWith(1, { name: 'checkout' });
    expect(props.onService).toHaveBeenNthCalledWith(2, { environment: 'production' });
    expect(props.onService).toHaveBeenNthCalledWith(3, { namespace: 'payments' });
    expect(props.onService).toHaveBeenNthCalledWith(4, { serviceInstanceId: 'checkout-7d9' });
    expect(props.onService).toHaveBeenNthCalledWith(5, { endpoint: '/checkout' });
    expect(screen.queryByText(/entity/iu)).toBeNull();
    view.rerender(<InstrumentationConfigureStep profiles={availableProfiles} {...props} />);
    expect(screen.getByRole('button', { name: /instrumentation\.v2\.profileKind\.server/ })).toBeEnabled();
    expect(
      screen.getByRole('button', { name: /instrumentation\.v2\.profileKind\.hertzbeat_collector/ })
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /instrumentation\.v2\.profileKind\.external_otel_collector/ })
    ).toBeDisabled();
    for (const destination of screen.getAllByRole('button', { name: /instrumentation\.v2\.profileKind\./ })) {
      expect(destination.querySelector('div')).toBeNull();
    }
    expect(screen.getByText('instrumentation.v2.profileReason.destinationUnavailable')).toBeVisible();
    expect(screen.getByText('instrumentation.v2.externalCollectorSetupHint')).toBeVisible();

    view.rerender(
      <InstrumentationConfigureStep profiles={{ schemaVersion: 2, status: 'unconfigured', profiles: [] }} {...props} />
    );
    expect(screen.getByText('instrumentation.v2.profile.unconfigured')).toBeInTheDocument();
    expect(screen.getByText('instrumentation.v2.hybridCollectorSetupHint')).toBeInTheDocument();
    expect(screen.getByText('instrumentation.v2.serverSetupHint')).toBeInTheDocument();
    expect(screen.getByText('instrumentation.v2.externalCollectorSetupHint')).toBeInTheDocument();
    expect(screen.queryByText(/https?:\/\//)).toBeNull();
    view.rerender(
      <InstrumentationConfigureStep
        profiles={{
          schemaVersion: 2,
          status: 'unavailable',
          errorCode: 'intake_profile_discovery_unavailable',
          profiles: []
        }}
        {...props}
      />
    );
    expect(screen.getByText('instrumentation.v2.profile.unavailable')).toBeInTheDocument();
  });

  it('generates an OTLP ingest token through a name and expiry modal without a credential field', () => {
    const onOpenToken = vi.fn();
    const onGenerateToken = vi.fn();
    render(
      <InstrumentationConfigureStep
        phase="destination"
        profiles={{
          schemaVersion: 2,
          status: 'available',
          defaultProfileId: 'server-default',
          profiles: [guide.intakeProfile]
        }}
        profileId="server-default"
        service={configureService}
        platformOptions={[]}
        canRender={false}
        rendering={false}
        renderError={false}
        token=""
        tokenDraft={{ name: 'Checkout ingest', expireSeconds: 2_592_000, scope: 'otlp-ingest' }}
        tokenGenerating={false}
        tokenError
        tokenAcknowledgementRequired={false}
        requiresToken
        canGenerateToken
        onParameters={vi.fn()}
        onTransport={vi.fn()}
        onProfile={vi.fn()}
        onService={vi.fn()}
        onPlatform={vi.fn()}
        onToken={vi.fn()}
        onRender={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        onOpenToken={onOpenToken}
        onCloseToken={vi.fn()}
        onTokenDraft={vi.fn()}
        onGenerateToken={onGenerateToken}
        onAcknowledgeToken={vi.fn()}
      />
    );
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('textbox', { name: 'instrumentation.token.name' })).toHaveValue('Checkout ingest');
    expect(within(dialog).getByText('instrumentation.token.fixedScope')).toBeInTheDocument();
    expect(within(dialog).getByText('instrumentation.token.generateError')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('combobox')).toHaveLength(1);
    expect(within(dialog).queryByLabelText('instrumentation.field.token')).toBeNull();
    expect(dialog.querySelector('input[type="password"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.token.generate' }));
    expect(onGenerateToken).toHaveBeenCalledOnce();
  });

  it('keeps manual token entry but removes generation for a non-writer capability', () => {
    const onToken = vi.fn();
    render(
      <InstrumentationConfigureStep
        phase="destination"
        profiles={{
          schemaVersion: 2,
          status: 'available',
          defaultProfileId: 'server-default',
          profiles: [guide.intakeProfile]
        }}
        profileId="server-default"
        service={configureService}
        platformOptions={[]}
        canRender={false}
        rendering={false}
        renderError={false}
        token=""
        tokenGenerating={false}
        tokenError={false}
        tokenAcknowledgementRequired={false}
        requiresToken
        canGenerateToken={false}
        onParameters={vi.fn()}
        onTransport={vi.fn()}
        onProfile={vi.fn()}
        onService={vi.fn()}
        onPlatform={vi.fn()}
        onToken={onToken}
        onRender={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        onOpenToken={vi.fn()}
        onCloseToken={vi.fn()}
        onTokenDraft={vi.fn()}
        onGenerateToken={vi.fn()}
        onAcknowledgeToken={vi.fn()}
      />
    );

    const tokenInput = screen.getByLabelText('instrumentation.field.token');
    fireEvent.change(tokenInput, { target: { value: 'existing-otlp-token' } });
    expect(onToken).toHaveBeenCalledWith('existing-otlp-token');
    expect(screen.queryByRole('button', { name: 'instrumentation.token.generateAccess' })).not.toBeInTheDocument();
  });

  it('shows endpoint security and an explicit Bearer risk for a selected plaintext destination', () => {
    render(
      <InstrumentationConfigureStep
        phase="destination"
        profiles={{
          schemaVersion: 2,
          status: 'available',
          defaultProfileId: 'server-default',
          profiles: [
            {
              ...guide.intakeProfile,
              endpoints: {
                http_protobuf: { url: 'http://example.test:4318', security: 'plaintext' }
              }
            }
          ]
        }}
        profileId="server-default"
        service={configureService}
        platformOptions={[]}
        canRender={false}
        rendering={false}
        renderError={false}
        token=""
        tokenGenerating={false}
        tokenError={false}
        tokenAcknowledgementRequired={false}
        requiresToken
        canGenerateToken
        onParameters={vi.fn()}
        onTransport={vi.fn()}
        onProfile={vi.fn()}
        onService={vi.fn()}
        onPlatform={vi.fn()}
        onToken={vi.fn()}
        onRender={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        onOpenToken={vi.fn()}
        onCloseToken={vi.fn()}
        onTokenDraft={vi.fn()}
        onGenerateToken={vi.fn()}
        onAcknowledgeToken={vi.fn()}
      />
    );
    expect(screen.getByText('instrumentation.v2.transport.http_protobuf')).toBeVisible();
    expect(screen.getByText('instrumentation.v2.security.plaintext')).toBeVisible();
    expect(screen.getByText('instrumentation.token.plaintextBearerWarning')).toBeVisible();
  });

  it('shows an unauthenticated destination without token controls, status, or Bearer warnings', () => {
    render(
      <InstrumentationConfigureStep
        phase="destination"
        profiles={{
          schemaVersion: 2,
          status: 'available',
          defaultProfileId: 'external-local',
          profiles: [noneGuide.intakeProfile]
        }}
        profileId="external-local"
        service={configureService}
        platformOptions={[]}
        canRender
        rendering={false}
        renderError={false}
        token=""
        tokenGenerating={false}
        tokenError={false}
        tokenAcknowledgementRequired={false}
        requiresToken={false}
        canGenerateToken={false}
        onParameters={vi.fn()}
        onTransport={vi.fn()}
        onProfile={vi.fn()}
        onService={vi.fn()}
        onPlatform={vi.fn()}
        onToken={vi.fn()}
        onRender={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        onOpenToken={vi.fn()}
        onCloseToken={vi.fn()}
        onTokenDraft={vi.fn()}
        onGenerateToken={vi.fn()}
        onAcknowledgeToken={vi.fn()}
      />
    );

    expect(screen.queryByLabelText('instrumentation.field.token')).not.toBeInTheDocument();
    expect(screen.queryByText('instrumentation.token.notGenerated')).not.toBeInTheDocument();
    expect(screen.queryByText('instrumentation.token.plaintextBearerWarning')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'instrumentation.token.generateAccess' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'instrumentation.action.generateGuide' })).toBeEnabled();
  });

  it('shows the full service identity for the active signal window', () => {
    const service = { ...guide.service, serviceInstanceId: 'service-worker-2', endpoint: '/orders/{orderId}' };
    const source = { sourceKind: 'existing_opentelemetry' as const, recipeId: 'logstash', service };
    render(
      <InstrumentationGuideWorkspace
        catalog={catalog}
        draft={{ ...source, sourceId: 'logstash', intakeProfileId: 'server-default' }}
        guide={{ ...guide, ...source }}
        token="valid-token-123"
        detecting={false}
        detectionError={false}
        onCopy={vi.fn()}
        onEdit={vi.fn()}
        onDetect={vi.fn()}
        onNewCheck={vi.fn()}
      />
    );
    for (const text of Object.values(service)) expect(screen.getByText(text)).toBeVisible();
  });

  it('shows an unstarted state for each expected signal before any query and no false receipt', () => {
    const view = render(
      <InstrumentationGuideWorkspace
        catalog={catalog}
        draft={{
          sourceId: 'quick_start',
          sourceKind: 'quick_start',
          intakeProfileId: 'server-default',
          service: guide.service
        }}
        guide={{ ...guide, signals: { metrics: 'unsupported', logs: 'supported', traces: 'preview' } }}
        token="valid-token-123"
        detecting={false}
        detectionError={false}
        onCopy={vi.fn()}
        onEdit={vi.fn()}
        onDetect={vi.fn()}
        onNewCheck={vi.fn()}
      />
    );
    expect(view.container.querySelectorAll('[data-signal-state]')).toHaveLength(3);
    expect(view.container.querySelector('[data-signal-state="metrics"]')).toHaveTextContent(
      'instrumentation.detection.excluded'
    );
    for (const key of ['logs', 'traces']) {
      expect(view.container.querySelector('[data-signal-state="' + key + '"]')).toHaveTextContent(
        'instrumentation.detection.idle'
      );
    }
    expect(view.container.querySelector('[data-received]')).toBeNull();
    expect(screen.queryByRole('link', { name: 'instrumentation.action.openExplore' })).toBeNull();
  });

  it.each([
    [
      '/*\n * Licensed to the Apache Software Foundation (ASF)\n * conventions under the License.\n */\n\n',
      'class Checkout {}'
    ],
    ['# Licensed to the Apache Software Foundation (ASF)\n# under the License.\n', 'javac Checkout.java'],
    ['<!--\nLicensed to the Apache Software Foundation (ASF)\nunder the License.\n-->\n', '<Project />']
  ])('keeps the Apache notice available without hiding the start of the example: %s', async (header, source) => {
    const onCopy = vi.fn().mockResolvedValue(undefined);
    const block = { ...guide.blocks[0]!, id: 'example_source', placeholders: [], content: header + source };
    const view = render(
      <InstrumentationGuideBlocks
        guide={{ ...guide, recipeId: 'java_java_jar_zero_code', blocks: [block] }}
        token=""
        parameters={{ example: true }}
        onCopy={onCopy}
      />
    );
    const license = screen.getByRole('button', { name: 'instrumentation.instructions.licenseHeader' });
    const code = view.container.querySelector('article pre code')!;
    expect(code.textContent).toBe(block.content);
    expect(code.querySelector('[hidden]')?.textContent).toBe(header);
    expect(license).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(license);
    expect(license).toHaveAttribute('aria-expanded', 'true');
    expect(code.querySelector('[hidden]')).toBeNull();
    fireEvent.click(license);
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.action.copy' }));
    await waitFor(() => expect(onCopy).toHaveBeenCalledWith(block));
  });

  it('can follow an application log in a read-only directory without offering sample writes', () => {
    const ids = ['configure_source', 'create_sample', 'start_collector', 'append_sample'];
    const blocks = ids.map(id => ({ ...guide.blocks[0]!, id }));
    const view = render(
      <InstrumentationGuideBlocks
        guide={{ ...guide, recipeId: 'hertzbeat_file_logs', blocks }}
        parameters={{ logPath: '/var/log/shop/*.log' }}
        token="valid-token-123"
        onCopy={vi.fn()}
      />
    );
    const visible = () =>
      Array.from(view.container.querySelectorAll('[data-guide-block]'), node => node.getAttribute('data-guide-block'));
    expect(visible()).toEqual(ids);
    const mode = screen.getByRole('checkbox', { name: 'instrumentation.instructions.useApplicationLog' });
    fireEvent.click(mode);
    expect(visible()).toEqual(['configure_source', 'start_collector']);
    expect(screen.getByText('instrumentation.instructions.applicationLog')).toBeVisible();
    fireEvent.click(mode);
    expect(visible()).toEqual(ids);
    const single = blocks.filter(item => !item.id.endsWith('_sample'));
    view.rerender(
      <InstrumentationGuideBlocks
        guide={{ ...guide, recipeId: 'hertzbeat_file_logs', blocks: single }}
        parameters={{ logPath: '/var/log/shop/app.log' }}
        token="valid-token-123"
        onCopy={vi.fn()}
      />
    );
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('instrumentation.instructions.applicationLog')).toBeVisible();
  });

  it.each(['java_spring_boot_zero_code', 'java_java_jar_zero_code'])(
    'keeps %s shell scripts optional, separate from the direct launch and out of samples and container instructions',
    async recipeId => {
      const onCopy = vi.fn().mockResolvedValue(undefined);
      const blocks = ['example_source', 'start_start_command', 'start_script_command', 'start_script_persistent'].map(
        id => ({
          ...guide.blocks[0]!,
          id,
          content: id === 'start_script_command' ? 'run ./start.sh' : id,
          placeholders: []
        })
      );
      const renderHost = (environment: string, example: boolean) => (
        <InstrumentationGuideBlocks
          environment={environment}
          parameters={{ example }}
          guide={{ ...guide, recipeId, blocks }}
          token=""
          onCopy={onCopy}
        />
      );
      const view = render(renderHost('vm', false));
      expect(view.container.querySelector('[data-optional="example"]')).toBeNull();
      const details = screen.getByText('instrumentation.instructions.script').closest('details')!;
      const alternative = within(details).getByText('run ./start.sh');
      expect(details).not.toHaveAttribute('open');
      expect(alternative).not.toBeVisible();
      expect(screen.getByText('instrumentation.instructions.scriptHint')).toBeVisible();
      expect(screen.getByText('instrumentation.instructions.own.java')).toBeVisible();
      fireEvent.click(within(details).getByText('instrumentation.instructions.script'));
      expect(alternative).toBeVisible();
      const persisted = within(details).getByText('start_script_persistent');
      expect(persisted).toBeVisible();
      expect(within(details).getByText('instrumentation.instructions.scriptSave')).toBeVisible();
      const copies = within(details).getAllByRole('button', { name: 'instrumentation.action.copy' });
      expect(copies).toHaveLength(2);
      fireEvent.click(copies[0]!);
      expect(await within(details).findByText('instrumentation.instructions.copied')).toBeVisible();
      expect(onCopy).toHaveBeenCalledWith(blocks[2]);
      fireEvent.click(copies[1]!);
      expect(onCopy).toHaveBeenLastCalledWith(blocks[3]);
      expect(within(details).queryByRole('button', { name: 'instrumentation.instructions.download' })).toBeNull();
      for (const mode of ['vm', 'docker', 'kubernetes']) {
        view.rerender(renderHost(mode, mode === 'vm'));
        expect(screen.queryByText('run ./start.sh')).toBeNull();
        expect(screen.queryByText('instrumentation.instructions.scriptHint')).toBeNull();
      }
    }
  );

  it.each(['hertzbeat_host_metrics', 'hertzbeat_prometheus'])(
    'does not ask the operator to wait two long collection intervals in a two minute check (%s)',
    recipeId => {
      const view = render(
        <InstrumentationGuideBlocks
          guide={{ ...guide, recipeId }}
          parameters={{ intervalSeconds: '300' }}
          token=""
          onCopy={vi.fn()}
        />
      );
      expect(screen.getByText('instrumentation.instructions.longInterval')).toBeVisible();
      view.rerender(
        <InstrumentationGuideBlocks
          guide={{ ...guide, recipeId }}
          parameters={{ intervalSeconds: '15' }}
          token=""
          onCopy={vi.fn()}
        />
      );
      expect(screen.queryByText('instrumentation.instructions.longInterval')).toBeNull();
    }
  );

  it.each([
    ['bash', undefined, 'singleShell'],
    ['dotenv', 'systemd', 'singleProcess'],
    ['dotenv', 'pm2', 'singleProcess'],
    ['dotenv', 'docker', 'singleContainer'],
    ['dotenv', 'compose', 'singleContainer'],
    ['dotenv', 'kubernetes', 'singleContainer'],
    ['dotenv', undefined, 'singleContainer']
  ] as const)('explains exporter precedence before copying %s for %s', (language, mode, expected) => {
    const block = { ...guide.blocks[0]!, id: 'configure_exporter', type: 'environment' as const, language };
    const launch = mode && { mode, target: 'orders', check: mode, source: 'node', intro: 'node', project: false };
    const view = render(<StepNote block={block} launch={launch} />);
    const advice = 'instrumentation.instructions.' + expected;
    expect(screen.getByText(advice)).toBeVisible();
    view.rerender(<StepNote block={{ ...block, id: 'configure_environment' }} launch={launch} />);
    expect(screen.queryByText(advice)).toBeNull();
  });

  it('exposes module creation before installing dependencies in an empty Go example directory', () => {
    const steps = [
      'example_setup',
      'example_source',
      'example_main',
      'install_install_command',
      'configure_exporter',
      'start_start_command'
    ];
    const sample = {
      ...guide,
      recipeId: 'go_go_generic_sdk',
      blocks: steps.map(id => ({
        ...guide.blocks[0]!,
        id,
        content: id === 'example_setup' ? 'go mod init example.invalid/checkout' : id
      }))
    };
    const view = render(
      <InstrumentationGuideBlocks
        guide={sample}
        environment="vm"
        parameters={{ launch: 'sample' }}
        token=""
        onCopy={vi.fn()}
      />
    );
    const initial = view.container.querySelector('[data-guide-task]');
    expect(initial).toHaveAttribute('data-guide-task', 'example');
    expect(initial).toHaveAttribute('open');
    expect(screen.getByText('go mod init example.invalid/checkout')).toBeVisible();
    expect(view.container.querySelector('[data-first-action]')).toHaveAttribute('data-first-action', 'example');
  });

  it.each([
    ['cpp_sdk', 'cpp_link', 'cpp_header', 'cpp_operation', 'hertzbeat_otel.hpp'],
    ['ruby_sdk', 'sdk_setup', 'sdk_example', 'sdk_call', 'stock_telemetry.rb'],
    ['swift_sdk', 'sdk_setup', 'sdk_example', 'sdk_call', 'StockTelemetry.swift'],
    ['rust_sdk', 'sdk_setup', 'sdk_example', 'sdk_call', 'src/stock_telemetry.rs'],
    ['elixir_sdk', 'sdk_setup', 'sdk_example', 'sdk_call', 'lib/stock_telemetry.ex'],
    ['go_go_generic_sdk', 'start_application_startup', 'start_sdk_initialization', 'go_operation', 'telemetry.go']
  ] as const)(
    'shows %s project steps by default and only downloads the new file',
    (recipeId, insert, helper, operation, file) => {
      const targets = ['elixir_sdk', 'swift_sdk'].includes(recipeId) ? ['sdk_target'] : [];
      const steps = [insert, ...targets, helper, operation, 'configure_exporter'];
      const blocks = steps.map(id => ({
        ...guide.blocks[0]!,
        id,
        titleKey: 'instrumentation.v2.block.' + id,
        type: 'code' as const,
        content: id,
        placeholders: []
      }));
      const view = render(
        <InstrumentationGuideBlocks guide={{ ...guide, recipeId, blocks }} environment="vm" token="" onCopy={vi.fn()} />
      );
      const panel = view.container.querySelector('[data-guide-task="project"]');
      expect(panel).toBeVisible();
      expect(view.container.querySelector('[data-optional="integrate"]')).toBeNull();
      expect(panel?.querySelectorAll('[data-download]')).toHaveLength(1);
      expect(panel?.querySelector('[data-save-as]')).toHaveTextContent(file);
      expect(panel?.querySelector('[data-code-preview]')).not.toHaveAttribute('open');
      expect(panel?.querySelector('[data-download]')).toBeVisible();
      expect(panel?.querySelector('[data-guide-block="' + operation + '"]')).toBeVisible();
      if (insert === 'sdk_setup') {
        for (const step of [insert, ...targets, helper, operation]) {
          const note = panel?.querySelector('[data-guide-block="' + step + '"] [data-guide-note]');
          expect(note).toBeVisible();
          expect(note).toHaveAttribute('data-guide-note', 'project.' + recipeId.split('_')[0] + '.' + step);
        }
      }
      fireEvent.click(panel!.querySelector('summary')!);
      expect(panel?.querySelector('[data-code-preview]')).toHaveAttribute('open');
      expect(panel?.querySelector('[data-code-preview] pre')).toBeVisible();
      expect(view.container.querySelector('[data-first-action]')).toHaveAttribute('data-first-action', 'project');
    }
  );

  it.each(['integrate', 'systemd', 'script'] as const)('keeps Swift relay instructions in %s mode', launch => {
    const relay = {
      ...noneGuide,
      recipeId: 'swift_sdk',
      intakeProfile: { ...noneGuide.intakeProfile, kind: 'external_otel_collector' as const }
    };
    render(
      <InstrumentationGuideBlocks guide={relay} environment="vm" parameters={{ launch }} token="" onCopy={vi.fn()} />
    );
    expect(screen.getByText('instrumentation.launch.swiftRelay')).toBeVisible();
  });

  it('reports only the outstanding signal while polling and stops prompting for traffic on receipt', () => {
    const props = { guide, token: '', onCopy: vi.fn() };
    const view = render(<InstrumentationGuideBlocks {...props} active response={detection} />);
    expect(view.container.querySelector('[data-pending]')).toHaveAttribute('data-pending', 'logs');
    expect(screen.queryByText('instrumentation.instructions.emit.quick')).toBeNull();
    const done = {
      ...detection,
      signals: { ...detection.signals, logs: { status: 'received' as const, lastReceivedAt: 1920 } },
      polling: { decision: 'complete' as const, deadlineAt: 121000 }
    };
    view.rerender(<InstrumentationGuideBlocks {...props} response={done} />);
    expect(view.container.querySelector('[data-pending]')).toBeNull();
    expect(screen.queryByText('instrumentation.instructions.emit.quick')).toBeNull();
    expect(screen.getByText('instrumentation.instructions.demoComplete')).toBeVisible();
    view.rerender(
      <InstrumentationGuideBlocks
        {...props}
        guide={{ ...guide, sourceKind: 'application', recipeId: 'java' }}
        response={done}
      />
    );
    expect(screen.queryByText('instrumentation.instructions.demoComplete')).toBeNull();
    expect(screen.getByText('instrumentation.instructions.complete')).toBeVisible();
  });

  it('opens the chosen Java example and exposes separate install, configure and trigger actions', () => {
    const ids = [
      'example_source',
      'example_setup',
      'install_install_and_verify_command',
      'configure_exporter',
      'start_start_command'
    ];
    const blocks = ids.map(id => ({ ...guide.blocks[0]!, id }));
    const view = render(
      <InstrumentationGuideBlocks
        guide={{ ...guide, recipeId: 'java_java_jar_zero_code', blocks }}
        parameters={{ example: true }}
        token="valid-token-123"
        onCopy={vi.fn()}
      />
    );
    expect(view.container.querySelector('[data-optional="example"]')).toHaveAttribute('open');
    expect(
      Array.from(view.container.querySelectorAll('[data-guide-task]')).map(el => el.getAttribute('data-guide-task'))
    ).toEqual(['example', 'install', 'configure', 'send']);
    expect(
      Array.from(view.container.querySelectorAll('[data-guide-block]')).map(el => el.getAttribute('data-guide-block'))
    ).toEqual(ids);
    expect(view.container.querySelector('[data-guide-task="send"] [data-guide-traffic]')).not.toBeNull();
  });

  it('counts executable steps separately from warnings and shows the finished state', () => {
    const check = { ...detection, polling: { ...detection.polling, decision: 'complete' as const } };
    render(
      <InstrumentationGuideBlocks
        guide={{
          ...guide,
          blocks: [
            {
              id: 'note',
              type: 'warning',
              titleKey: 'instrumentation.v2.block.warning',
              executionLocationKey: 'instrumentation.location.application_host',
              placeholders: []
            },
            ...guide.blocks
          ]
        }}
        token="example-token"
        onCopy={vi.fn()}
        response={check}
      />
    );
    expect(screen.getByText('1.')).toBeVisible();
    expect(screen.getByText('instrumentation.instructions.demoComplete')).toBeVisible();
    expect(screen.queryByText('instrumentation.instructions.start')).toBeNull();
  });

  it('keeps the token masked until the operator explicitly reveals one block', () => {
    const onAcknowledgeToken = vi.fn();
    render(
      <InstrumentationGuideWorkspace
        catalog={catalog}
        draft={{
          sourceId: 'quick_start',
          sourceKind: 'quick_start',
          recipeId: 'telemetrygen',
          intakeProfileId: 'server-default',
          service: guide.service
        }}
        guide={guide}
        token="valid-token-123"
        tokenAcknowledgementRequired
        detection={detection}
        detecting={false}
        detectionError={false}
        onCopy={vi.fn().mockResolvedValue(undefined)}
        onEdit={vi.fn()}
        onDetect={vi.fn()}
        onNewCheck={vi.fn()}
        onAcknowledgeToken={onAcknowledgeToken}
      />
    );
    const destination = within(screen.getByRole('complementary', { name: 'instrumentation.v2.destination' }));
    expect(destination.getByText('instrumentation.token.guideAcknowledgementRequired')).toBeVisible();
    expect(destination.getByRole('button', { name: 'token.copy' })).toBeEnabled();
    expect(destination.getByRole('button', { name: 'instrumentation.token.acknowledge' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'common.edit' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.token.acknowledge' }));
    expect(onAcknowledgeToken).toHaveBeenCalledOnce();
    expect(screen.getByText('instrumentation.instructions.secret')).toBeVisible();
    expect(screen.queryByText('token=valid-token-123')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.instructions.show' }));
    expect(screen.getByText('token=valid-token-123')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.instructions.hide' }));
    expect(screen.queryByText('token=valid-token-123')).toBeNull();
    expect(screen.getByText('instrumentation.instructions.prepare.quick')).toBeVisible();
    expect(screen.getByText('instrumentation.instructions.repeat')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.help.title' }));
    expect(screen.getByText('instrumentation.help.source.quick')).toBeVisible();
    expect(screen.getByText('https://example.test/otlp')).toBeVisible();
    expect(screen.getByText('instrumentation.v2.security.tls')).toBeVisible();
    expect(screen.queryByText('[object Object]')).toBeNull();
    expect(guide.blocks[0]!.content).toBe('token=${HERTZBEAT_TOKEN}');
    expect(screen.getByRole('button', { name: 'instrumentation.action.openExplore' })).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'instrumentation.action.openExplore' })).toBeNull();
    expect(screen.getByRole('button', { name: 'instrumentation.action.newDetection' })).toBeDisabled();
    expect(screen.getByText('instrumentation.detection.status.waiting')).toBeInTheDocument();
    expect(screen.getByText('instrumentation.detection.excluded')).toBeVisible();
    expect(guideCss).toMatch(/\.workspace\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(guideCss).toMatch(/\.workspaceBody\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\) minmax\(330px/);
  });

  it('renders and copies backend no-auth guide blocks without token UI or substitution', async () => {
    const onCopy = vi.fn().mockResolvedValue(undefined);
    render(
      <InstrumentationGuideWorkspace
        catalog={catalog}
        draft={{
          sourceId: 'quick_start',
          sourceKind: 'quick_start',
          recipeId: 'telemetrygen',
          intakeProfileId: 'external-local',
          service: noneGuide.service
        }}
        guide={noneGuide}
        token=""
        detecting={false}
        detectionError={false}
        onCopy={onCopy}
        onEdit={vi.fn()}
        onDetect={vi.fn()}
        onNewCheck={vi.fn()}
      />
    );

    const command = screen.getByRole('group', { name: 'instrumentation.v2.block.configure_exporter' });
    expect(command).toHaveAttribute('tabindex', '0');
    expect(command).toContainElement(screen.getByText('endpoint: http://otel.example.test:4318'));
    expect(screen.getByRole('complementary', { name: 'instrumentation.v2.selection' })).toBeVisible();
    expect(screen.getByRole('complementary', { name: 'instrumentation.v2.destination' })).toBeVisible();
    expect(screen.getByText('endpoint: http://otel.example.test:4318')).toBeVisible();
    expect(screen.queryByText('instrumentation.instructions.secret')).toBeNull();
    expect(screen.queryByText('instrumentation.token.notGenerated')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'instrumentation.action.startDetection' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'instrumentation.action.retryDetection' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.action.copy' }));
    await waitFor(() => expect(onCopy).toHaveBeenCalledWith(noneGuide.blocks[0]));
  });

  it.each([
    { viewport: 390, rows: 4 },
    { viewport: 1280, rows: 2 }
  ])(
    'keeps component details readable at $viewport px and marks an absent version accurately',
    ({ viewport, rows }) => {
      const matchMedia = window.matchMedia;
      vi.spyOn(window, 'matchMedia').mockImplementation(query => {
        const width = query.match(/\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)/);
        const matches = width
          ? width[1] === 'min'
            ? viewport >= Number(width[2])
            : viewport <= Number(width[2])
          : false;
        return { ...matchMedia(query), matches };
      });
      render(
        <InstrumentationGuideBlocks
          guide={{
            ...guide,
            components: [
              {
                name: 'OpenTelemetry Collector',
                sourceUrl: 'https://github.com/open-telemetry/opentelemetry-collector',
                version: null,
                versionPolicy: 'language_specific',
                license: 'Apache-2.0',
                installationLocationKey: 'instrumentation.location.otel_collector',
                official: true,
                bundledWithHertzBeat: false,
                dependencies: [],
                artifacts: []
              }
            ]
          }}
          token=""
          onCopy={vi.fn().mockResolvedValue(undefined)}
        />
      );
      expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(rows);
      const reference = within(screen.getByRole('table')).getByText('OpenTelemetry Collector');
      expect(reference).toHaveAttribute('target', '_blank');
      expect(reference).toHaveAttribute('rel', 'noopener noreferrer');
      expect(screen.getByText('instrumentation.v2.versionNotApplicable')).toBeInTheDocument();
      expect(screen.queryByText('common.unavailable')).not.toBeInTheDocument();
    }
  );

  it.each(['linux_arm64', 'linux_amd64'])('names the private %s distribution and keeps the guide open', platform => {
    render(
      <InstrumentationGuideBlocks
        guide={{ ...guide, recipeId: 'hertzbeat_prometheus' }}
        token=""
        hostPlatform={platform}
        onCopy={vi.fn().mockResolvedValue(undefined)}
      />
    );
    expect(screen.getByText(`apache-hertzbeat-collector-2.0.0-bin-${platform}.tar.gz`)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'instrumentation.instructions.distributions' });
    expect(link).toHaveAttribute('href', 'https://hertzbeat.apache.org/docs/download/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('handles token validation and clipboard rejection without an unhandled promise', async () => {
    const onCopy = vi.fn().mockRejectedValue(new Error('private token must not surface'));
    render(<InstrumentationGuideBlocks guide={guide} token="invalid token" onCopy={onCopy} />);
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.action.copy' }));
    await waitFor(() => expect(notifications.warning).toHaveBeenCalledWith('instrumentation.copyFailed'));
    expect(JSON.stringify(notifications.warning.mock.calls)).not.toContain('private token');
  });
});

function ApplicationQuestionHarness() {
  const [draft, setDraft] = useState(() => selectSource(catalog, 'java'));
  return (
    <InstrumentationSourceStep
      catalog={catalog}
      draft={draft}
      onSource={vi.fn()}
      onApplicationAnswer={(field, value) =>
        setDraft(current => answerApplicationQuestion(current, catalog, field, value))
      }
    />
  );
}

const catalog = {
  schemaVersion: 2 as const,
  groups: [
    { id: 'quick_start', labelKey: 'instrumentation.v2.directory.group.quick_start' },
    { id: 'applications', labelKey: 'instrumentation.v2.directory.group.applications' },
    { id: 'logs', labelKey: 'instrumentation.v2.directory.group.logs' }
  ],
  sources: [
    {
      id: 'quick_start',
      labelKey: 'instrumentation.v2.directory.source.quick_start',
      descriptionKey: 'instrumentation.v2.directory.source.quick_start_description',
      iconKey: 'quick-start',
      groupIds: ['quick_start'],
      support: 'supported' as const,
      sourceKind: 'quick_start' as const,
      recipeIds: ['telemetrygen'],
      signals: { metrics: 'supported' as const, logs: 'supported' as const, traces: 'supported' as const }
    },
    {
      id: 'java',
      labelKey: 'instrumentation.v2.directory.source.java',
      descriptionKey: 'instrumentation.v2.directory.source.java_description',
      iconKey: 'java',
      groupIds: ['applications'],
      support: 'supported' as const,
      sourceKind: 'application' as const,
      recipeIds: ['java_spring', 'java_jar'],
      signals: { metrics: 'supported' as const, logs: 'preview' as const, traces: 'supported' as const }
    },
    {
      id: 'fluent_bit',
      labelKey: 'instrumentation.v2.directory.source.fluent_bit',
      descriptionKey: 'instrumentation.v2.directory.source.fluent_bit_description',
      iconKey: 'fluent-bit',
      groupIds: ['logs'],
      support: 'unsupported' as const,
      recipeIds: [],
      signals: { metrics: 'unsupported' as const, logs: 'unsupported' as const, traces: 'unsupported' as const }
    },
    {
      id: 'logstash',
      labelKey: 'instrumentation.v2.directory.source.logstash',
      descriptionKey: 'instrumentation.v2.directory.source.logstash_description',
      iconKey: 'logstash',
      groupIds: ['applications', 'logs'],
      support: 'preview' as const,
      sourceKind: 'existing_opentelemetry' as const,
      recipeIds: ['logstash'],
      signals: { metrics: 'unsupported' as const, logs: 'preview' as const, traces: 'unsupported' as const }
    }
  ],
  recipes: [
    {
      id: 'telemetrygen',
      kind: 'quick_start' as const,
      labelKey: 'instrumentation.v2.recipe.telemetrygen',
      preview: false,
      environments: ['docker'],
      platforms: ['linux_amd64'],
      signals: { metrics: 'supported' as const, logs: 'supported' as const, traces: 'supported' as const },
      components: [],
      blocksPreview: ['command' as const]
    },
    {
      id: 'logstash',
      kind: 'existing_opentelemetry' as const,
      labelKey: 'instrumentation.v2.recipe.logstash',
      preview: true,
      environments: ['vm'],
      platforms: ['linux_arm64'],
      signals: { metrics: 'unsupported' as const, logs: 'preview' as const, traces: 'unsupported' as const },
      components: [],
      blocksPreview: ['code' as const]
    },
    {
      id: 'java_spring',
      kind: 'application' as const,
      labelKey: 'instrumentation.v2.recipe.java_spring',
      preview: false,
      language: 'java',
      framework: 'spring_boot',
      method: 'zero_code',
      environments: ['docker', 'kubernetes'],
      platforms: ['linux_amd64'],
      signals: { metrics: 'supported' as const, logs: 'preview' as const, traces: 'supported' as const },
      components: [],
      blocksPreview: ['environment' as const]
    },
    {
      id: 'java_jar',
      kind: 'application' as const,
      labelKey: 'instrumentation.v2.recipe.java_jar',
      preview: false,
      language: 'java',
      framework: 'java_jar',
      method: 'zero_code',
      environments: ['docker'],
      platforms: ['linux_amd64'],
      signals: { metrics: 'supported' as const, logs: 'preview' as const, traces: 'supported' as const },
      components: [],
      blocksPreview: ['environment' as const]
    }
  ]
};

const context = {
  serviceName: 'checkout',
  serviceNamespace: 'shop',
  environment: 'prod',
  intakeProfileId: 'server-default',
  startedAt: 1000,
  detectedAt: 2000
};
const configureService = {
  name: 'checkout',
  namespace: 'default',
  environment: 'default'
};
const guide = {
  schemaVersion: 2 as const,
  sourceKind: 'quick_start' as const,
  recipeId: 'opentelemetry_telemetrygen',
  intakeProfile: {
    id: 'server-default',
    kind: 'server' as const,
    availability: 'available' as const,
    gateway: 'server' as const,
    supportedTransports: ['http_protobuf' as const],
    endpoints: { http_protobuf: { url: 'https://example.test/otlp', security: 'tls' as const } },
    authentication: 'bearer_token' as const,
    authorizationHeader: 'Authorization' as const
  },
  service: { name: 'checkout', namespace: 'shop', environment: 'prod' },
  signals: { metrics: 'supported' as const, logs: 'supported' as const, traces: 'supported' as const },
  components: [],
  secretPlaceholders: {
    authorizationToken: { marker: '${HERTZBEAT_TOKEN}' as const, kind: 'authorization_token' as const }
  },
  blocks: [
    {
      id: 'send',
      type: 'command' as const,
      titleKey: 'instrumentation.v2.block.send_metrics',
      executionLocationKey: 'instrumentation.location.application_host',
      language: 'shell',
      content: 'token=${HERTZBEAT_TOKEN}',
      placeholders: ['authorizationToken' as const]
    }
  ]
};
const noneGuide = {
  ...guide,
  intakeProfile: {
    id: 'external-local',
    kind: 'external_otel_collector' as const,
    availability: 'available' as const,
    gateway: 'external' as const,
    supportedTransports: ['http_protobuf' as const],
    endpoints: { http_protobuf: { url: 'http://otel.example.test:4318', security: 'plaintext' as const } },
    authentication: 'none' as const,
    authorizationHeader: null
  },
  secretPlaceholders: {},
  blocks: [
    {
      id: 'configure',
      type: 'code' as const,
      titleKey: 'instrumentation.v2.block.configure_exporter',
      executionLocationKey: 'instrumentation.location.otel_collector',
      language: 'yaml',
      content: 'endpoint: http://otel.example.test:4318',
      placeholders: []
    }
  ]
};
const detection = {
  schemaVersion: 2 as const,
  detectedAt: 2000,
  context: {
    sourceKind: 'quick_start' as const,
    recipeId: 'opentelemetry_telemetrygen',
    service: guide.service,
    intakeProfileId: 'server-default',
    startedAt: 1000,
    windowEndAt: 121000
  },
  signals: {
    metrics: { status: 'received' as const, lastReceivedAt: 1900 },
    logs: { status: 'waiting' as const, errorCode: 'signal_not_received' as const },
    traces: { status: 'unsupported' as const, errorCode: 'signal_not_supported' as const }
  },
  polling: { decision: 'continue_polling' as const, pollAfterMs: 3000, deadlineAt: 121000 },
  queryJumpContext: context,
  queryJumps: [
    { signal: 'metrics' as const, enabled: true, context },
    { signal: 'logs' as const, enabled: false, context },
    { signal: 'traces' as const, enabled: false, context }
  ]
};
