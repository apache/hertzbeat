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
import 'reflect-metadata';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import enSource from '@/assets/i18n/en-us.json?raw';
import zhSource from '@/assets/i18n/zh-cn.json?raw';
import { BrowserOperatorPanel } from '@/features/credentials';
import { BrowserSessionField } from './browser-session-field';

const api = vi.hoisted(() => ({
  catalog: vi.fn(),
  open: vi.fn(),
  command: vi.fn(),
  finish: vi.fn(),
  cancel: vi.fn(),
  refetch: vi.fn()
}));
vi.mock('@flowgram.ai/free-layout-editor', () => ({ useCurrentEntity: () => ({ id: 'sign-in' }) }));
vi.mock('@/features/browser-domain-policy', () => ({
  BrowserDomainApprovals: ({
    active,
    sessionKey,
    operatorId
  }: {
    active: boolean;
    sessionKey: string;
    operatorId: string;
  }) =>
    active && (
      <output data-testid="domain-approvals" data-session-key={sessionKey}>
        {operatorId}
      </output>
    )
}));
vi.mock('@/features/credentials', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/credentials')>()),
  useBrowserSessionCatalog: api.catalog
}));
vi.mock('@/features/credentials/api/browser-session-api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/features/credentials/api/browser-session-api')>()),
  openBrowserSession: api.open,
  operatorCommand: api.command,
  finishBrowserSession: api.finish,
  cancelBrowserSession: api.cancel
}));

const en: Record<string, string> = JSON.parse(enSource);
const zh: Record<string, string> = JSON.parse(zhSource);

const session = {
  id: 'session-1',
  name: 'Example session',
  loginUrl: 'https://example.test/login',
  targetOrigin: 'https://example.test',
  readyText: 'Signed in',
  authOrigins: [],
  credentialRef: '',
  retentionMinutes: 30,
  generation: 1,
  status: 'READY' as const,
  issueSequence: 0
};
const data = { sessionRef: session.id, targetUrl: 'https://example.test/page' };
const keys = ['sessions.manualBrowser.open', 'sessions.manualBrowser.hint'] as const;
const translated = (locale: Record<string, string>, key: string) => locale[key] ?? key;

async function renderField(language = 'en-us', value: Record<string, unknown> = data) {
  const i18n = createInstance();
  await i18n.init({
    lng: language,
    fallbackLng: false,
    lowerCaseLng: true,
    keySeparator: false,
    resources: { 'en-us': { translation: en }, 'zh-cn': { translation: zh } }
  });
  const update = vi.fn();
  const view = render(
    <I18nextProvider i18n={i18n}>
      <BrowserSessionField data={value} update={update} />
    </I18nextProvider>
  );
  return { ...view, i18n, update };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.catalog.mockReturnValue({
    data: { encryptionReady: true, sessions: [session, { ...session, id: 'session-2' }] },
    isPending: false,
    isError: false,
    refetch: api.refetch
  });
  api.open.mockResolvedValue({ id: 'operator-1', expiresAt: 600000 });
  api.command.mockImplementation((_id, input) =>
    Promise.resolve(
      input.type === 'frame' ? { image: 'Zml4dHVyZQ==', width: 1120, height: 720, origin: session.targetOrigin } : {}
    )
  );
  api.finish.mockResolvedValue(session);
  api.cancel.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('manual browser entry beside the selected inspection session', () => {
  it.each([
    ['en-us', en],
    ['zh-cn', zh]
  ])('opens only on explicit action and reuses remote controls (%s)', async (language, locale) => {
    const view = await renderField(language);
    expect(api.open).not.toHaveBeenCalled();
    expect(screen.getByText(translated(locale, keys[1]))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: translated(locale, keys[0]) }));
    expect(api.open).toHaveBeenCalledExactlyOnceWith(session.id);
    fireEvent.load(await screen.findByTestId('operator-frame'));
    const approvals = within(screen.getByRole('dialog')).getByTestId('domain-approvals');
    expect(approvals).toHaveTextContent('operator-1');
    expect(approvals).toHaveAttribute('data-session-key', 'operator:operator-1');
    const surface = screen.getByLabelText(translated(locale, 'sessions.operatorSurface'));
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 560, 360));
    fireEvent.click(surface, { clientX: 140, clientY: 90 });
    fireEvent.input(surface, { target: { value: 'fixture input' } });
    await waitFor(() => expect(api.command).toHaveBeenCalledWith('operator-1', { type: 'click', x: 280, y: 180 }));
    await waitFor(() =>
      expect(api.command).toHaveBeenCalledWith('operator-1', { type: 'text', text: 'fixture input' })
    );
    fireEvent.click(screen.getByRole('button', { name: translated(locale, 'common.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.cancel).toHaveBeenCalledExactlyOnceWith('operator-1');
    expect(api.refetch).toHaveBeenCalledOnce();
    expect(view.update).not.toHaveBeenCalled();
  });

  it.each(['missing', 'revoked', 'origin mismatch', 'encryption unavailable', 'catalog failed'])(
    'does not open an unavailable selection: %s',
    async reason => {
      const query = api.catalog();
      if (reason === 'revoked') query.data.sessions = [{ ...session, status: 'REVOKED' }];
      if (reason === 'origin mismatch') query.data.sessions = [{ ...session, targetOrigin: 'https://other.test' }];
      if (reason === 'encryption unavailable') query.data.encryptionReady = false;
      if (reason === 'catalog failed') query.isError = true;
      await renderField('en-us', reason === 'missing' ? { ...data, sessionRef: '' } : data);
      const button = screen.queryByRole('button', { name: translated(en, keys[0]) });
      if (button) expect(button).toBeDisabled();
      else expect(reason).toBe('missing');
      expect(api.open).not.toHaveBeenCalled();
    }
  );

  it('does not create duplicate operators while opening', async () => {
    let resolve!: (value: { id: string; expiresAt: number }) => void;
    api.open.mockReturnValue(
      new Promise(done => {
        resolve = done;
      })
    );
    await renderField();
    const button = screen.getByRole('button', { name: translated(en, keys[0]) });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(api.open).toHaveBeenCalledOnce();
    await act(async () => {
      resolve({ id: 'operator-1', expiresAt: 600000 });
      await Promise.resolve();
    });
    await screen.findByTestId('operator-frame');
  });

  it('shows the existing safe error and allows an explicit retry', async () => {
    api.open.mockRejectedValueOnce(new Error('OPERATOR_UNAVAILABLE'));
    await renderField();
    fireEvent.click(screen.getByRole('button', { name: translated(en, keys[0]) }));
    await screen.findByText(translated(en, 'sessions.errors.OPERATOR_UNAVAILABLE'));
    const button = await screen.findByRole('button', { name: translated(en, keys[0]) });
    expect(button).not.toBeDisabled();
    expect(api.open).toHaveBeenCalledOnce();
    fireEvent.click(button);
    await screen.findByTestId('operator-frame');
    expect(api.open).toHaveBeenCalledTimes(2);
  });

  it('cancels a late operator instead of attaching it to a different selected session', async () => {
    let resolve!: (value: { id: string; expiresAt: number }) => void;
    api.open.mockReturnValue(
      new Promise(done => {
        resolve = done;
      })
    );
    const view = await renderField();
    fireEvent.click(screen.getByRole('button', { name: translated(en, keys[0]) }));
    view.rerender(
      <I18nextProvider i18n={view.i18n}>
        <BrowserSessionField data={{ ...data, sessionRef: 'session-2' }} update={view.update} />
      </I18nextProvider>
    );
    await act(async () => {
      resolve({ id: 'old-operator', expiresAt: 600000 });
      await Promise.resolve();
    });
    expect(api.cancel).toHaveBeenCalledExactlyOnceWith('old-operator');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.open).toHaveBeenCalledExactlyOnceWith(session.id);
  });

  it('ends its active operator when the editor field unmounts', async () => {
    const view = await renderField();
    fireEvent.click(screen.getByRole('button', { name: translated(en, keys[0]) }));
    await screen.findByTestId('operator-frame');
    view.unmount();
    await waitFor(() => expect(api.cancel).toHaveBeenCalledExactlyOnceWith('operator-1'));
  });

  it('keeps verification and saved-login behavior without changing the flow draft', async () => {
    const view = await renderField();
    fireEvent.click(screen.getByRole('button', { name: translated(en, keys[0]) }));
    await screen.findByTestId('operator-frame');
    fireEvent.click(screen.getByRole('button', { name: translated(en, 'sessions.finish') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.finish).toHaveBeenCalledExactlyOnceWith('operator-1');
    expect(api.refetch).toHaveBeenCalledOnce();
    expect(view.update).not.toHaveBeenCalled();
  });

  it('preserves the original credentials-page panel copy by default', async () => {
    const view = await renderField('en-us', { ...data, sessionRef: '' });
    view.rerender(
      <I18nextProvider i18n={view.i18n}>
        <BrowserOperatorPanel id="operator-1" close={vi.fn()} />
      </I18nextProvider>
    );
    expect(screen.getByText(translated(en, 'sessions.operator'))).toBeInTheDocument();
    fireEvent.load(await screen.findByTestId('operator-frame'));
    expect(screen.getByText(translated(en, 'sessions.operatorHint'))).toBeInTheDocument();
  });

  it('provides complete separate English and Chinese messages for the new entry', () => {
    for (const key of keys) {
      expect(translated(en, key)).not.toBe(key);
      expect(translated(zh, key)).not.toBe(key);
      expect(translated(en, key)).not.toMatch(/\p{Script=Han}/u);
      expect(translated(zh, key)).not.toBe(translated(en, key));
    }
  });
});
