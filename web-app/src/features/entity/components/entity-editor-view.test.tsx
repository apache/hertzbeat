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
import { ConfigProvider } from 'antd';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { emptyEntityEditorDraft } from '../model/entity-editor-model';
import { EntityEditorView, type EntityEditorViewProps } from './entity-editor-view';

describe('EntityEditorView', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(cleanup);

  it.each(['loading', 'missing', 'unavailable', 'error'] as const)('keeps %s distinct from the editable form', kind => {
    renderView({ evidence: { kind } });
    expect(screen.queryByRole('button', { name: 'Register' })).not.toBeInTheDocument();
    expect(document.querySelector('[data-hb-operational-page]')).toHaveAttribute('data-mode', 'form');
    expect(document.querySelector('.ant-empty-image')).not.toBeInTheDocument();
  });

  it('starts with the service identity and separates deployment from catalog management', () => {
    const { rerender } = renderView();
    expect(screen.getByRole('heading', { name: 'Register resource manually' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Resource type' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Service name.*service\.name/ })).toBeRequired();
    expect(screen.getByRole('combobox', { name: /service\.namespace/ })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Display name' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Deployment' }));
    expect(screen.getByRole('combobox', { name: /deployment\.environment\.name/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Catalog management' }));
    expect(screen.getByRole('combobox', { name: 'Tier' })).toBeInTheDocument();
    rerender(view({ draft: { ...emptyEntityEditorDraft, type: 'host' } }));
    expect(screen.getByRole('textbox', { name: /Host name.*host\.name/ })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /service\.namespace|Tier|Lifecycle/ })).not.toBeInTheDocument();
    rerender(view({ draft: { ...emptyEntityEditorDraft, type: 'api' } }));
    expect(screen.getByRole('textbox', { name: 'API name' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Lifecycle' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Tier' })).not.toBeInTheDocument();
  });

  it.each(['zh-CN', 'zh-TW'] as const)(
    'shows bilingual technical terms in %s and keeps actions local',
    async locale => {
      await loadLocale(locale);
      try {
        renderView();
        expect(screen.getByRole('textbox', { name: /service\.name/ })).toHaveAccessibleName(
          expect.stringContaining(i18n.t('entity.editor.names.service'))
        );
        fireEvent.click(screen.getByRole('button', { name: i18n.t('entity.editor.groups.management') }));
        expect(screen.getByRole('combobox', { name: /Tier/ })).toHaveAccessibleName(
          i18n.t('entity.editor.fields.tier')
        );
        expect(screen.getByRole('button', { name: i18n.t('common.cancel') })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: i18n.t('entity.editor.register') })).toBeInTheDocument();
      } finally {
        cleanup();
        await loadLocale('en-US');
      }
    }
  );

  it('distinguishes a registered observation from the editable catalog name', () => {
    renderView({
      mode: 'edit',
      draft: { ...emptyEntityEditorDraft, type: 'service', name: 'otel-abc' },
      linkedService: { name: 'checkout', namespace: 'shop' }
    });
    const reported = screen.getByRole('textbox', { name: /service\.name$/ });
    expect(reported).toHaveValue('checkout');
    expect(reported).toHaveAttribute('readonly');
    fireEvent.click(screen.getByRole('button', { name: 'Catalog management' }));
    expect(screen.getByRole('textbox', { name: 'Catalog name' })).toHaveValue('otel-abc');
  });

  it('labels a catalog-only host name without promising to overwrite its explicit telemetry identities', () => {
    renderView({
      mode: 'edit',
      draft: { ...emptyEntityEditorDraft, type: 'host', name: 'catalog-host' },
      catalogOnly: true
    });
    expect(screen.getByRole('textbox', { name: 'Catalog name' })).toHaveValue('catalog-host');
    expect(screen.queryByText('host.name')).not.toBeInTheDocument();
  });

  it('links the visible labels to their inputs and reveals invalid management fields', async () => {
    const submit = vi.fn(() => ({ labels: 'invalid' as const }));
    const { rerender } = renderView({}, { submit });
    const name = screen.getByRole('textbox', { name: /Service name.*service\.name/ });
    expect(document.querySelector(`label[for="${name.id}"]`)).toBeInTheDocument();
    expect(name).toBeRequired();
    expect(screen.getByRole('button', { name: 'Catalog management' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    rerender(view({ errors: { labels: 'invalid' } }, { submit }));
    const labels = await screen.findByRole('textbox', { name: /labels/i });
    await waitFor(() => expect(labels).toHaveAttribute('aria-invalid', 'true'));
    expect(labels).toHaveAccessibleDescription(i18n.t('entity.editor.validation.labels.invalid'));
  });

  it('uses backend suggestions without blocking the form when they are unavailable', () => {
    renderView({ suggestions: { kind: 'unavailable' } });
    expect(screen.getByRole('combobox', { name: /service\.namespace/ })).toBeEnabled();
    expect(screen.getByText('Suggestions are unavailable. You can still enter values.')).toBeInTheDocument();
  });

  it('passes dirty state to cancel and surfaces safe validation and permission failures', async () => {
    const cancel = vi.fn();
    const change = vi.fn();
    const { rerender } = renderView({}, { cancel, change });
    fireEvent.change(screen.getByRole('textbox', { name: /Service name.*service\.name/ }), {
      target: { value: 'checkout' }
    });
    expect(change).toHaveBeenCalledWith('name', 'checkout');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledWith();

    rerender(view({ errors: { name: 'required' }, saveFailure: 'permission' }, { cancel, change }));
    expect(await screen.findByText('Name is required.')).toBeInTheDocument();
    expect(screen.getByText('You do not have permission to save this resource.')).toBeInTheDocument();
  });

  it('disables the complete form while a submitted snapshot is saving', () => {
    renderView({ saving: true });

    expect(screen.getByRole('combobox', { name: 'Resource type' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: /Service name.*service\.name/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Catalog management' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  });

  it('renders write-route permission without exposing an editable form', () => {
    renderView({ evidence: { kind: 'permission' } });
    expect(screen.getByText('You do not have permission to save this resource.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

function renderView(
  statePatch: Partial<EntityEditorViewProps['state']> = {},
  actionsPatch: Partial<EntityEditorViewProps['actions']> = {}
) {
  return render(view(statePatch, actionsPatch));
}

function view(
  statePatch: Partial<EntityEditorViewProps['state']> = {},
  actionsPatch: Partial<EntityEditorViewProps['actions']> = {}
) {
  return (
    <I18nextProvider i18n={i18n}>
      <ConfigProvider button={{ autoInsertSpace: false }}>
        <EntityEditorView
          state={{
            mode: 'new',
            evidence: { kind: 'ready' },
            suggestions: { kind: 'ready', value: undefined },
            draft: { ...emptyEntityEditorDraft, type: 'service' },
            dirty: false,
            errors: {},
            saving: false,
            ...statePatch
          }}
          actions={{ change: () => undefined, submit: () => undefined, cancel: () => undefined, ...actionsPatch }}
        />
      </ConfigProvider>
    </I18nextProvider>
  );
}
