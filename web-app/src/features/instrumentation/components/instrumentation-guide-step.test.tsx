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
import { afterEach, describe, expect, it, vi } from 'vitest';

import { saveBrowserDownload } from '@/shared/browser-download';
import type { GuideBlock } from '../model/instrumentation-v2-contract';
import { InstructionBlock } from './instrumentation-guide-step';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/shared/browser-download', () => ({ saveBrowserDownload: vi.fn() }));

const notifications = vi.hoisted(() => ({ success: vi.fn(), warning: vi.fn() }));
vi.mock('antd', async importOriginal => {
  const actual = await importOriginal<typeof import('antd')>();
  return { ...actual, App: { useApp: () => ({ message: notifications }) } };
});

const token = 'sample-credential-123';
const name = 'instrumentation.instructions.download';
const body = 'service: checkout\nmessage: "São Paulo · 21 °C"\n';

function mount(file: string | undefined, changes: Partial<GuideBlock> = {}) {
  const block: GuideBlock = {
    id: 'configure_source',
    type: 'code',
    titleKey: 'instrumentation.v2.block.configure_source',
    executionLocationKey: 'instrumentation.location.application_host',
    language: 'yaml',
    content: body,
    placeholders: [],
    ...changes
  };
  const onCopy = vi.fn().mockResolvedValue(undefined);
  render(<InstructionBlock position={1} block={block} file={file} token={token} onCopy={onCopy} />);
  return onCopy;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each(['install_pecl', 'configure_image'])('shows host PHP permissions only for the PECL command (%s)', id => {
  mount(undefined, { id, type: 'command' });
  expect(Boolean(screen.queryByText('instrumentation.instructions.peclAccess'))).toBe(id === 'install_pecl');
});

describe('guide file actions', () => {
  it.each(['wizard.yml', 'cmd/application/main.go', 'Sources/checkout/main.swift'])(
    'preserves the destination of %s and saves the exact text on request',
    async file => {
      mount(file);
      expect(screen.getByText(file)).toBeVisible();
      expect(saveBrowserDownload).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name }));
      expect(saveBrowserDownload).toHaveBeenCalledTimes(1);
      const artifact = vi.mocked(saveBrowserDownload).mock.calls[0]![0];
      expect(artifact.filename).toBe(file.split('/').at(-1));
      expect(artifact.data.type).toBe('text/plain;charset=utf-8');
      const contents = await new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsText(artifact.data);
      });
      expect(contents).toBe(body);
    }
  );

  it('keeps the copy action available when the browser blocks a download', async () => {
    const copy = mount('wizard.yml');
    vi.mocked(saveBrowserDownload).mockImplementationOnce(() => {
      throw new Error('Browser denied the download');
    });
    fireEvent.click(screen.getByRole('button', { name }));
    expect(notifications.warning).toHaveBeenCalledWith('instrumentation.instructions.downloadFailed');
    expect(copy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'instrumentation.action.copy' }));
    expect(await screen.findByRole('button', { name: 'instrumentation.instructions.copied' })).toBeVisible();
    expect(copy).toHaveBeenCalledWith(expect.objectContaining({ content: body }));
  });

  it.each<[string | undefined, Partial<GuideBlock>]>([
    [undefined, {}],
    ['php.ini', { id: 'install_php_extension' }],
    ['app.yml', { content: '${HERTZBEAT_TOKEN}', placeholders: ['authorizationToken'] }],
    ['app.yml', { content: '${HERTZBEAT_TOKEN}' }],
    ['app.yml', { content: token }],
    [token + '.yml', {}],
    ['../app.yml', {}],
    ['app.yml', { type: 'command' }],
    ['app.yml', { type: 'environment' }]
  ])('keeps ambiguous or sensitive blocks out of downloads (%#)', (file, changes) => {
    mount(file, changes);
    expect(screen.queryByRole('button', { name })).toBeNull();
    expect(saveBrowserDownload).not.toHaveBeenCalled();
  });
});
