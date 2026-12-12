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
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiMessageError, apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import { forgetBrowserOperator, openBrowserSession } from '../api/browser-session-api';
import { BrowserOperatorPanel, BrowserSessionsPage } from './browser-sessions-page';

vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  apiMessageGet: vi.fn(),
  apiMessagePostWithErrorEnvelope: vi.fn()
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
vi.mock('@/features/browser-domain-policy', () => ({
  BrowserDomainApprovals: ({ active, sessionKey }: { active: boolean; sessionKey: string }) =>
    active && <output>{sessionKey}</output>
}));
const sdk = vi.hoisted(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
vi.mock('@m1k1o/neko', () => ({ WebRTCTransport: { supported: () => true } }));
vi.mock('@/platform/neko/neko-session', () => ({ connectNekoSession: sdk.connect }));

const post = vi.mocked(apiMessagePostWithErrorEnvelope);
const image = { image: 'Zml4dHVyZQ==', width: 1120, height: 720, origin: 'https://site.invalid' };
const frame = { type: 'frame' };
const savedLogin = {
  id: 'login',
  name: 'Fixture',
  loginUrl: image.origin,
  targetOrigin: image.origin,
  readyText: 'Ready',
  authOrigins: [],
  credentialRef: '',
  retentionMinutes: 30,
  generation: 1,
  status: 'READY',
  issueSequence: 0
};
function pendingReply() {
  let resolve!: (reply: unknown) => void;
  const promise = new Promise<unknown>(done => {
    resolve = done;
  });
  return {
    promise,
    resolve: (value: unknown) =>
      act(async () => {
        resolve(value);
        await promise;
      })
  };
}
const button = (name: string) => screen.getByRole('button', { name });
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const click = (name: string) =>
  act(() => {
    fireEvent.click(button(name));
    return Promise.resolve();
  });
function panel(id: string, close = vi.fn()) {
  return (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <BrowserOperatorPanel id={id} close={close} />
    </ConfigProvider>
  );
}

async function open(id = 'operator', lifetime = 600_000) {
  post.mockResolvedValueOnce({ id, expiresAt: Date.now() + lifetime });
  await openBrowserSession('login');
  const { clientId } = post.mock.lastCall![1] as { clientId: string };
  const path = '/api/browser-sessions/operators/' + id;
  const desktop = {
    provider: 'neko',
    sessionId: 'viewer',
    serverUrl: path + '/desktop/' + clientId,
    width: 1280,
    height: 720
  };
  return { id, command: path + '/command', clientId, desktop };
}

beforeEach(() => {
  vi.useFakeTimers();
  post.mockReset();
  sdk.connect.mockReset().mockImplementation((_element, _url, changed) => {
    changed('disconnected');
    return { disconnect: sdk.disconnect, setInteractive: vi.fn() };
  });
  sdk.disconnect.mockClear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  forgetBrowserOperator('operator');
  forgetBrowserOperator('replacement');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('renders the live viewer immediately and reconnects only after its bound frame succeeds', async () => {
  const attempt = await open();
  post.mockResolvedValue({ desktop: attempt.desktop, origin: image.origin });
  render(panel(attempt.id));
  await tick(250);
  expect(screen.getByRole('group', { name: 'inspection.browser.neko.desktop' })).toBeVisible();
  expect(screen.getByText('operator:operator')).toBeVisible();
  expect(screen.getByText(image.origin)).toBeVisible();
  expect(screen.queryByTestId('operator-frame')).toBeNull();
  expect(screen.queryByLabelText('sessions.input')).toBeNull();
  expect(screen.queryByRole('button', { name: 'sessions.keys.Tab' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'sessions.send' })).toBeNull();
  expect(screen.queryByText('sessions.operatorHint')).toBeNull();
  await tick(3100);
  expect(post).toHaveBeenCalledTimes(2);
  expect(sdk.connect.mock.calls[0]?.[1]).toBe(attempt.desktop.serverUrl);
  post.mockResolvedValueOnce(image);
  await click('inspection.browser.neko.retry');
  expect(post).toHaveBeenLastCalledWith(attempt.command, { ...frame, clientId: attempt.clientId });
  expect(screen.getByText('sessions.errors.OPERATOR_UNAVAILABLE')).toBeVisible();
  expect(sdk.connect).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('operator-frame')).toBeNull();
  await tick(2000);
  expect(post).toHaveBeenCalledTimes(3);
  await click('inspection.browser.neko.retry');
  expect(post).toHaveBeenLastCalledWith(attempt.command, { ...frame, clientId: attempt.clientId });
  expect(sdk.connect).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('sessions.errors.OPERATOR_UNAVAILABLE')).toBeNull();
});

it('waits for the first image, then polls it and preserves an explicit verification error', async () => {
  const attempt = await open();
  post.mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValue(image);
  render(panel(attempt.id));
  expect(screen.queryByLabelText('sessions.input')).toBeNull();
  await tick();
  await tick(1200);
  expect(screen.getByText('common.loading', { selector: '[role="status"]' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull();
  expect(screen.queryByTestId('operator-frame')).toBeNull();
  await tick(1000);
  expect(screen.getByTestId('operator-frame')).toBeVisible();
  expect(screen.queryByText('sessions.errors.OPERATOR_UNAVAILABLE')).toBeNull();
  post.mockRejectedValueOnce(new Error('OPERATOR_UNAVAILABLE'));
  await tick(1000);
  expect(screen.getByText('sessions.errors.OPERATOR_UNAVAILABLE')).toBeVisible();
  await tick(1000);
  expect(screen.queryByText('sessions.errors.OPERATOR_UNAVAILABLE')).toBeNull();
  fireEvent.load(screen.getByTestId('operator-frame'));
  const surface = screen.getByLabelText('sessions.operatorSurface');
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 560, 360));
  await act(() => {
    fireEvent.click(surface, { clientX: 150, clientY: 110 });
    return Promise.resolve();
  });
  expect(post).toHaveBeenLastCalledWith(attempt.command, { type: 'click', x: 280, y: 180 });
  await act(() => {
    fireEvent.keyDown(surface, { key: 'Tab' });
    return Promise.resolve();
  });
  expect(post).toHaveBeenLastCalledWith(attempt.command, { type: 'key', key: 'Tab' });
  post.mockRejectedValueOnce(new Error('AUTH_SUCCESS_NOT_CONFIRMED'));
  await click('sessions.finish');
  await tick(2000);
  expect(post).toHaveBeenLastCalledWith(attempt.command, { ...frame, clientId: attempt.clientId });
  expect(screen.getByText('sessions.errors.AUTH_SUCCESS_NOT_CONFIRMED')).toBeVisible();
  expect(sdk.connect).not.toHaveBeenCalled();
});

it('discards typing queued behind an unconfirmed remote click', async () => {
  const attempt = await open();
  post.mockResolvedValue(image);
  render(panel(attempt.id));
  await tick(250);
  fireEvent.load(screen.getByTestId('operator-frame'));
  const surface = screen.getByLabelText('sessions.operatorSurface');
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 560, 360));
  const clickReply = pendingReply();
  post.mockReturnValueOnce(clickReply.promise);
  fireEvent.click(surface, { clientX: 60, clientY: 80 });
  fireEvent.input(surface, { target: { value: 'sample' } });
  await clickReply.resolve({ unexpectedField: true });
  expect(post).toHaveBeenLastCalledWith(attempt.command, { type: 'click', x: 120, y: 160 });
  expect(screen.getByText('sessions.operatorInputUnconfirmed')).toBeVisible();
  fireEvent.click(surface, { clientX: 60, clientY: 80 });
  await act(() => {
    fireEvent.input(surface, { target: { value: 'new sample' } });
    return Promise.resolve();
  });
  expect(post).toHaveBeenLastCalledWith(attempt.command, { type: 'text', text: 'new sample' });
});

it('stops waiting for a missing first image and can start discovery again', async () => {
  const attempt = await open();
  post.mockResolvedValue({});
  render(panel(attempt.id));
  await tick();
  for (let second = 0; second < 17; second++) await tick(1000);
  expect(screen.getByText('sessions.errors.OPERATOR_UNAVAILABLE')).toBeVisible();
  const count = post.mock.calls.length;
  await tick(3000);
  expect(post).toHaveBeenCalledTimes(count);
  await click('common.retry');
  expect(screen.getByText('common.loading', { selector: '[role="status"]' })).toBeVisible();
  post.mockResolvedValue(image);
  await tick(1000);
  expect(screen.getByTestId('operator-frame')).toBeVisible();
});

it('discards pending input when the next screenshot belongs to a different origin', async () => {
  const attempt = await open();
  post.mockResolvedValue(image);
  render(panel(attempt.id));
  await tick();
  fireEvent.load(screen.getByTestId('operator-frame'));
  const surface = screen.getByLabelText('sessions.operatorSurface');
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 560, 360));
  const nextFrame = pendingReply();
  post.mockReturnValueOnce(nextFrame.promise);
  await tick(1000);
  fireEvent.click(surface, { clientX: 60, clientY: 80 });
  fireEvent.input(surface, { target: { value: 'sample' } });
  await nextFrame.resolve({ ...image, origin: 'https://next.example' });
  expect(post).toHaveBeenLastCalledWith(attempt.command, { ...frame, clientId: attempt.clientId });
  expect(screen.getByText('https://next.example')).toBeVisible();
});

it('retries a transient read error while discovering the first screenshot', async () => {
  const attempt = await open();
  post
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new ApiMessageError('OPERATOR_UNAVAILABLE', { status: 400 }))
    .mockResolvedValue(image);
  render(panel(attempt.id));
  await tick();
  await tick(1000);
  expect(screen.queryByRole('button', { name: 'common.retry' })).toBeNull();
  await tick(1000);
  expect(screen.getByTestId('operator-frame')).toBeVisible();
});

it('keeps the startup view while the worker has only a browser-internal screenshot', async () => {
  const attempt = await open();
  post.mockResolvedValueOnce({ image: image.image, width: image.width, height: image.height }).mockResolvedValue(image);
  render(panel(attempt.id));
  await tick(250);
  expect(screen.queryByLabelText('sessions.operatorSurface')).toBeNull();
  expect(screen.queryByTestId('operator-frame')).toBeNull();
  await tick(1000);
  expect(screen.getByTestId('operator-frame')).toBeVisible();
});

it('stops first-frame discovery on an access error and keeps input unavailable', async () => {
  const attempt = await open();
  post.mockResolvedValueOnce({}).mockRejectedValue(new ApiMessageError('ACCESS_DENIED', { status: 403 }));
  render(panel(attempt.id));
  await tick();
  await tick(2000);
  expect(screen.getByText('sessions.errors.ACCESS_DENIED')).toBeVisible();
  expect(screen.queryByTestId('operator-frame')).toBeNull();
  const count = post.mock.calls.length;
  await tick(3000);
  expect(post).toHaveBeenCalledTimes(count);
});

it.each(['desktop', 'image'])('retires the %s surface at expiry and ignores an outstanding frame', async transport => {
  const attempt = await open('operator', 2000);
  const native = transport === 'desktop';
  const reply = native ? { desktop: attempt.desktop } : image;
  post.mockResolvedValue(reply);
  const close = vi.fn();
  render(panel(attempt.id, close));
  await tick(250);
  if (native) expect(sdk.connect).toHaveBeenCalledOnce();
  else expect(screen.getByTestId('operator-frame')).toBeVisible();
  const late = pendingReply();
  post.mockReturnValueOnce(late.promise);
  if (native) await click('inspection.browser.neko.retry');
  await tick(2000);
  expect(screen.getByText('sessions.errors.OPERATOR_NOT_FOUND')).toBeVisible();
  expect(button('sessions.finish')).toBeDisabled();
  expect(screen.queryByText('operator:operator')).toBeNull();
  expect(screen.queryByRole('group', { name: 'inspection.browser.neko.desktop' })).toBeNull();
  expect(screen.queryByTestId('operator-frame')).toBeNull();
  await click('common.cancel');
  expect(close).toHaveBeenCalledOnce();
  expect(post).toHaveBeenLastCalledWith('/api/browser-sessions/operators/operator/cancel', {});
  const count = post.mock.calls.length;
  await late.resolve(reply);
  await tick(2000);
  expect(post).toHaveBeenCalledTimes(count);
  if (native) {
    expect(sdk.connect).toHaveBeenCalledOnce();
    expect(sdk.disconnect).toHaveBeenCalledOnce();
  }
});

it('removes snapshot interaction when a poll announces an invalid desktop and permits only native recovery', async () => {
  const attempt = await open();
  post.mockResolvedValue(image);
  render(panel(attempt.id));
  await tick(250);
  post.mockResolvedValueOnce({ desktop: { ...attempt.desktop, serverUrl: 'https://elsewhere.invalid' } });
  await tick(1000);
  expect(screen.queryByTestId('operator-frame')).toBeNull();
  expect(screen.queryByLabelText('sessions.input')).toBeNull();
  expect(sdk.connect).not.toHaveBeenCalled();
  const count = post.mock.calls.length;
  await tick(2000);
  expect(post).toHaveBeenCalledTimes(count);
  await click('common.retry');
  expect(screen.queryByTestId('operator-frame')).toBeNull();
  post.mockResolvedValueOnce({ desktop: attempt.desktop });
  await click('common.retry');
  expect(sdk.connect).toHaveBeenCalledOnce();
});

it('honors a denied reconnect and keeps approvals available for a later authorized retry', async () => {
  const attempt = await open();
  post.mockResolvedValue({ desktop: attempt.desktop });
  render(panel(attempt.id));
  await tick(250);
  post.mockRejectedValueOnce(new ApiMessageError('ACCESS_DENIED', { status: 403 }));
  await click('inspection.browser.neko.retry');
  expect(screen.getByText('sessions.errors.ACCESS_DENIED')).toBeVisible();
  expect(screen.getByText('operator:operator')).toBeVisible();
  expect(sdk.connect).toHaveBeenCalledOnce();
  expect(screen.queryByTestId('operator-frame')).toBeNull();
  const count = post.mock.calls.length;
  await tick(3000);
  expect(post).toHaveBeenCalledTimes(count);
  await click('inspection.browser.neko.retry');
  expect(sdk.disconnect).toHaveBeenCalledOnce();
  expect(sdk.connect).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('sessions.errors.ACCESS_DENIED')).toBeNull();
});

it('ignores an old desktop retry after replacing the operator and a verification reply after unmount', async () => {
  const first = await open();
  post.mockResolvedValue({ desktop: first.desktop });
  const closeFirst = vi.fn();
  const view = render(panel(first.id, closeFirst));
  await tick(250);
  const retry = pendingReply();
  post.mockReturnValueOnce(retry.promise);
  await click('inspection.browser.neko.retry');
  const second = await open('replacement');
  const closeSecond = vi.fn();
  post.mockResolvedValue(image);
  view.rerender(panel(second.id, closeSecond));
  expect(screen.queryByRole('group', { name: 'inspection.browser.neko.desktop' })).toBeNull();
  await tick(250);
  expect(screen.getByTestId('operator-frame')).toBeVisible();
  await retry.resolve({ desktop: first.desktop });
  expect(screen.getByTestId('operator-frame')).toBeVisible();
  expect(sdk.connect).toHaveBeenCalledOnce();
  expect(sdk.disconnect).toHaveBeenCalledOnce();
  const finish = pendingReply();
  post.mockReturnValueOnce(finish.promise);
  await click('sessions.finish');
  view.unmount();
  await finish.resolve(savedLogin);
  expect(closeFirst).not.toHaveBeenCalled();
  expect(closeSecond).not.toHaveBeenCalled();
});

it('opens from settings, verifies through the existing endpoint, and cancels a later open that outlives the page', async () => {
  vi.useRealTimers();
  vi.mocked(apiMessageGet).mockImplementation(path =>
    Promise.resolve(
      path === '/api/browser-sessions'
        ? { encryptionReady: true, sessions: [savedLogin] }
        : { encryptionReady: true, items: [] }
    )
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <BrowserSessionsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const renew = await screen.findByRole('button', { name: 'sessions.renew' });
  post.mockResolvedValueOnce({ id: 'operator', expiresAt: Date.now() + 600_000 }).mockResolvedValue(image);
  fireEvent.click(renew);
  await screen.findByTestId('operator-frame');
  const { clientId } = post.mock.calls[0]![1] as { clientId: string };
  expect(post.mock.calls[1]).toEqual(['/api/browser-sessions/operators/operator/command', { type: 'frame', clientId }]);
  post.mockResolvedValueOnce(savedLogin);
  await click('sessions.finish');
  expect(post).toHaveBeenLastCalledWith('/api/browser-sessions/operators/operator/finish', {});
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const late = pendingReply();
  post.mockReturnValueOnce(late.promise);
  fireEvent.click(renew);
  expect(post).toHaveBeenLastCalledWith('/api/browser-sessions/login/open', { clientId: expect.any(String) });
  expect(post.mock.lastCall![1]).not.toEqual({ clientId });
  view.unmount();
  await late.resolve({ id: 'replacement', expiresAt: Date.now() + 600_000 });
  expect(post).toHaveBeenLastCalledWith('/api/browser-sessions/operators/replacement/cancel', {});
  client.clear();
});
