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

import { useState } from 'react';
import { App } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelProfileEditor } from './model-profile-editor';
import type { ReturnTypeOfModelCenter } from '../model/model-center-view';
afterEach(cleanup);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
it('keeps errors inside the model dialog and never submits an invalid profile', async () => {
  const publish = vi.fn();
  const controller = {
    editor: null,
    edit: vi.fn(),
    providers: { view: { providers: [] } },
    busy: false,
    failed: true,
    publish
  } as unknown as ReturnTypeOfModelCenter;
  render(
    <App>
      <ModelProfileEditor controller={controller} />
    </App>
  );
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('alert')).toHaveTextContent('modelCenter.errors.REQUEST_FAILED');
  fireEvent.click(within(dialog).getByRole('button', { name: 'modelCenter.publish' }));
  await waitFor(() => expect(dialog.querySelectorAll('.ant-form-item-has-error').length).toBeGreaterThan(0));
  expect(publish).not.toHaveBeenCalled();
});
describe('model dialog unsaved values', () => {
  it('uses the shared discard confirmation before losing a draft', async () => {
    const edit = vi.fn();
    const controller = {
      editor: null,
      edit,
      providers: { view: { providers: [] } },
      busy: false,
      failed: false,
      publish: vi.fn()
    } as unknown as ReturnTypeOfModelCenter;
    render(
      <App>
        <ModelProfileEditor controller={controller} />
      </App>
    );
    fireEvent.change(screen.getByLabelText('modelCenter.name'), { target: { value: 'Synthetic draft' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'common.cancel' }).at(-1)!);
    expect((await screen.findAllByText('common.unsavedChangesConfirm')).length).toBeGreaterThan(0);
    expect(edit).not.toHaveBeenCalled();
  });
});

it('clears a discarded model draft when the dialog is reopened', async () => {
  function Harness() {
    const [editor, edit] = useState<ReturnTypeOfModelCenter['editor']>(null);
    const controller = {
      editor,
      edit,
      providers: { view: { providers: [] } },
      busy: false,
      failed: false,
      publish: vi.fn()
    } as unknown as ReturnTypeOfModelCenter;
    return (
      <App>
        <button onClick={() => edit(null)}>Reopen</button>
        {editor !== undefined && <ModelProfileEditor key={editor?.revisionId ?? 'new'} controller={controller} />}
      </App>
    );
  }
  render(<Harness />);
  fireEvent.change(screen.getByLabelText('modelCenter.name'), { target: { value: 'Discarded name' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'common.cancel' }).at(-1)!);
  fireEvent.click(await screen.findByRole('button', { name: 'common.discardChanges' }));
  await waitFor(() => expect(screen.queryByLabelText('modelCenter.name')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
  expect(await screen.findByLabelText('modelCenter.name')).toHaveValue('');
});

it('publishes a visual profile with its selected adapter', async () => {
  const publish = vi.fn();
  const controller = {
    editor: { name: 'Visual monitoring', providerUid: 'provider', capability: 'VISION', modelFamily: 'gpt-5' },
    edit: vi.fn(),
    providers: {
      view: {
        providers: [
          {
            uid: 'provider',
            type: 'openai-compatible',
            model: 'fixture-model',
            baseUrl: 'https://model.example.test/v1'
          }
        ]
      }
    },
    families: { data: ['gpt-5', 'gemini'], isPending: false },
    busy: false,
    failed: false,
    publish
  } as unknown as ReturnTypeOfModelCenter;
  render(
    <App>
      <ModelProfileEditor controller={controller} />
    </App>
  );
  fireEvent.click(screen.getByRole('button', { name: 'modelCenter.publish' }));
  await waitFor(() =>
    expect(publish).toHaveBeenCalledWith({
      name: 'Visual monitoring',
      providerUid: 'provider',
      capability: 'VISION',
      modelFamily: 'gpt-5'
    })
  );
  expect(publish.mock.calls[0]?.[0]).not.toHaveProperty('owner');
  expect(publish.mock.calls[0]?.[0]).not.toHaveProperty('enabled');
  publish.mockClear();
  fireEvent.change(screen.getByLabelText('modelCenter.name'), { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'modelCenter.publish' }));
  await waitFor(() => expect(screen.getByLabelText('modelCenter.name')).toHaveAttribute('aria-invalid', 'true'));
  expect(publish).not.toHaveBeenCalled();
});

it('retries a failed visual family read without discarding the draft', async () => {
  const refetch = vi.fn();
  const controller = {
    editor: { name: 'Visual draft', providerUid: 'provider', capability: 'VISION' },
    providers: { view: { providers: [] } },
    families: { data: undefined, isPending: false, isError: true, refetch },
    edit: vi.fn(),
    publish: vi.fn()
  } as unknown as ReturnTypeOfModelCenter;
  render(
    <App>
      <ModelProfileEditor controller={controller} />
    </App>
  );
  fireEvent.click(await screen.findByRole('button', { name: 'common.retry' }));
  expect(refetch).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('modelCenter.name')).toHaveValue('Visual draft');
});

it('protects a conflicting draft when the operator loads the latest revision', async () => {
  const reloadEditor = vi.fn();
  const controller = {
    editor: { name: 'Current', providerUid: 'provider', capability: 'LANGUAGE' },
    edit: vi.fn(),
    providers: { view: { providers: [] } },
    failed: true,
    errorCode: 'MODEL_PROFILE_VERSION_CONFLICT',
    needsLatest: true,
    reloadEditor,
    publish: vi.fn()
  } as unknown as ReturnTypeOfModelCenter;
  render(
    <App>
      <ModelProfileEditor controller={controller} />
    </App>
  );
  fireEvent.change(screen.getByLabelText('modelCenter.name'), { target: { value: 'Unsaved name' } });
  expect(screen.getByRole('button', { name: 'modelCenter.publish' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'modelCenter.loadLatest' }));
  expect(reloadEditor).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: 'common.discardChanges' }));
  await waitFor(() => expect(reloadEditor).toHaveBeenCalledOnce());
});

it('requires a compatible provider before a visual revision can be submitted', async () => {
  const publish = vi.fn();
  const controller = {
    editor: { name: 'Visual', providerUid: 'responses', capability: 'VISION', modelFamily: 'gpt-5' },
    edit: vi.fn(),
    providers: {
      view: {
        providers: [
          { uid: 'responses', type: 'openai-compatible', protocol: 'responses', model: 'Responses provider' },
          { uid: 'chat', type: 'openai-compatible', protocol: 'chat-completions', model: 'Chat provider' },
          { uid: 'identity', type: 'bedrock-iam', model: 'Identity provider' }
        ]
      }
    },
    families: { data: ['gpt-5'], isPending: false },
    publish
  } as unknown as ReturnTypeOfModelCenter;
  render(
    <App>
      <ModelProfileEditor controller={controller} />
    </App>
  );
  fireEvent.click(screen.getByRole('button', { name: 'modelCenter.publish' }));
  await waitFor(() => expect(document.querySelector('.ant-form-item-has-error')).toBeInTheDocument());
  expect(publish).not.toHaveBeenCalled();
});
