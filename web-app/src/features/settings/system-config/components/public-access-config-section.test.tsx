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

// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const controller = vi.hoisted(() => ({
  actions: { discard: vi.fn(), retry: vi.fn(), save: vi.fn(), update: vi.fn() },
  state: {
    kind: 'ready' as const,
    current: {
      publicBaseUrl: 'https://hertzbeat.example.test/ops',
      serverOtlpHttpEndpoint: '',
      serverOtlpGrpcEndpoint: ''
    },
    dirty: false,
    saving: false,
    valid: true
  }
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

vi.mock('../controller/use-system-config-action-capabilities', () => ({
  useSystemConfigActionCapabilities: () => ({ canConfigure: true })
}));
vi.mock('../controller/use-public-access-config-controller', () => ({
  usePublicAccessConfigController: () => controller
}));

import { ServerIntakeSetup } from '../pages/server-intake-setup';
import { PublicAccessConfigSection } from './public-access-config-section';

describe('PublicAccessConfigSection', () => {
  afterEach(() => {
    cleanup();
    controller.state.current.serverOtlpHttpEndpoint = '';
    controller.state.current.serverOtlpGrpcEndpoint = '';
    vi.clearAllMocks();
  });

  it('returns focus to the intake setup action when the dialog closes', async () => {
    render(<ServerIntakeSetup onSaved={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: 'systemConfig.publicAccess.configureServer' });
    trigger.focus();
    fireEvent.click(trigger);
    screen.getByRole('textbox', { name: 'systemConfig.publicAccess.otlpHttp' }).focus();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it('keeps OTLP overrides collapsed until the operator opens advanced settings', () => {
    renderSection();

    const details = screen.getByRole('button', { name: 'systemConfig.publicAccess.advancedTitle' });
    expect(details).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('textbox', { name: 'systemConfig.publicAccess.otlpHttp' })).toHaveAccessibleDescription(
      /systemConfig\.publicAccess\.otlpHttpHelp/
    );
    expect(screen.getByRole('textbox', { name: 'systemConfig.publicAccess.otlpGrpc' })).toBeEnabled();
  });

  it('offers an explicit HTTP suggestion and never assumes a gRPC listener', () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'systemConfig.publicAccess.advancedTitle' }));
    expect(screen.getByPlaceholderText('https://hertzbeat.example.test/ops/api/otlp')).toHaveValue('');
    expect(screen.getByRole('textbox', { name: 'systemConfig.publicAccess.otlpGrpc' })).not.toHaveAttribute(
      'placeholder'
    );
    expect(controller.actions.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'systemConfig.publicAccess.useHttp' }));
    expect(controller.actions.update).toHaveBeenCalledWith(
      'serverOtlpHttpEndpoint',
      'https://hertzbeat.example.test/ops/api/otlp'
    );
    expect(controller.actions.save).not.toHaveBeenCalled();
  });

  it('explains why the gRPC field cannot contain the HTTP receiver path', () => {
    controller.state.current.serverOtlpGrpcEndpoint = 'https://receiver.example.test/api/otlp';
    renderSection();
    expect(screen.getByRole('textbox', { name: 'systemConfig.publicAccess.otlpGrpc' })).toHaveAccessibleDescription(
      expect.stringContaining('systemConfig.publicAccess.invalidGrpc')
    );
  });

  it('opens advanced settings when an OTLP override is already configured', () => {
    controller.state.current.serverOtlpHttpEndpoint = 'https://collector.example.test/v1/metrics';

    renderSection();

    expect(screen.getByRole('button', { name: 'systemConfig.publicAccess.advancedTitle' })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
  });

  it('places discard before save for a changed address', () => {
    render(
      <PublicAccessConfigSection
        canConfigure
        state={{ ...controller.state, dirty: true }}
        actions={controller.actions}
      />
    );
    expect(screen.getByRole('button', { name: 'systemConfig.discard' })).toAppearBefore(
      screen.getByRole('button', { name: 'common.save' })
    );
  });
});

function renderSection() {
  return render(<PublicAccessConfigSection canConfigure state={controller.state} actions={controller.actions} />);
}
