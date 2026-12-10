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
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import enSource from '@/assets/i18n/en-us.json?raw';
import { NekoViewer as LocalizedViewer } from './index';
import { NekoViewer } from './neko-viewer';
import type { NekoViewerStatus } from './neko-session';

const sdk = vi.hoisted(() => ({ connect: vi.fn(), supported: vi.fn(), disconnect: vi.fn(), interactive: vi.fn() }));
vi.mock('@m1k1o/neko', () => ({ WebRTCTransport: { supported: sdk.supported } }));
vi.mock('./neko-session', () => ({ connectNekoSession: sdk.connect }));
const labels = {
  desktop: 'Live browser',
  connecting: 'Connecting',
  occupied: 'Occupied',
  readOnly: 'View only',
  disconnected: 'Disconnected',
  authenticationFailed: 'Access denied',
  unavailable: 'Unavailable',
  retry: 'Reconnect'
};
beforeEach(() => {
  sdk.supported.mockReturnValue(true);
  vi.stubGlobal('ResizeObserver', class {});
  sdk.connect.mockImplementation((_element, _url, changed: (value: NekoViewerStatus) => void) => {
    changed('disconnected');
    return { disconnect: sdk.disconnect, setInteractive: sdk.interactive };
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
function viewer(refresh: () => Promise<boolean>) {
  return render(
    <NekoViewer serverUrl="/desktop" sessionId="session" disabled={false} labels={labels} refresh={refresh} />
  );
}

it('confirms the current HertzBeat lease before recreating the official client', async () => {
  let confirm!: (value: boolean) => void;
  const refresh = vi.fn(
    () =>
      new Promise<boolean>(resolve => {
        confirm = resolve;
      })
  );
  viewer(refresh);
  fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(sdk.connect).toHaveBeenCalledOnce();
  expect(screen.getByRole('status')).toHaveTextContent('Connecting');
  expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  await act(async () => {
    confirm(true);
    await Promise.resolve();
  });
  expect(sdk.disconnect).toHaveBeenCalledOnce();
  expect(sdk.connect).toHaveBeenCalledTimes(2);
});

it('does not retry an expired or closed lease when refresh rejects recovery', async () => {
  viewer(vi.fn().mockResolvedValue(false));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    await Promise.resolve();
  });
  expect(sdk.connect).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled();
});

it('exposes the same localized reconnect control to recording and login renewal', async () => {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { translation: JSON.parse(enSource) } } });
  const refresh = vi.fn().mockResolvedValue(false);
  render(
    <I18nextProvider i18n={i18n}>
      <LocalizedViewer serverUrl="/desktop" sessionId="session" disabled={false} refresh={refresh} />
    </I18nextProvider>
  );
  expect(screen.getByRole('group', { name: 'Live browser' })).toBeVisible();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    await Promise.resolve();
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect(sdk.connect).toHaveBeenCalledOnce();
});

it('does not recreate a client after a pending refresh outlives the viewer', async () => {
  let confirm!: (value: boolean) => void;
  const { unmount } = viewer(
    () =>
      new Promise<boolean>(resolve => {
        confirm = resolve;
      })
  );
  fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
  unmount();
  await act(async () => {
    confirm(true);
    await Promise.resolve();
  });
  expect(sdk.connect).toHaveBeenCalledOnce();
});

it('renders safe stage facts and rejects updates from a replaced attempt', () => {
  const diagnostic = {
    stage: 'offer' as const,
    reason: 'deadline' as const,
    authenticated: true,
    sessionConnected: true,
    offerReceived: true,
    clientConnection: 'connecting' as const,
    transport: 'connecting' as const,
    videoPlayable: false,
    videoPlaying: false
  };
  const view = render(
    <NekoViewer
      serverUrl="/desktop"
      sessionId="one"
      disabled={false}
      labels={labels}
      diagnosticText={value => value.stage + ':' + value.reason}
    />
  );
  const previous = sdk.connect.mock.calls[0]![4] as (value: typeof diagnostic) => void;
  act(() => previous(diagnostic));
  expect(screen.getByText('offer:deadline')).toBeTruthy();
  view.rerender(
    <NekoViewer
      serverUrl="/desktop"
      sessionId="two"
      disabled={false}
      labels={labels}
      diagnosticText={value => value.stage + ':' + value.reason}
    />
  );
  act(() => previous(diagnostic));
  expect(screen.queryByText('offer:deadline')).toBeNull();
  view.unmount();
  act(() => previous(diagnostic));
});
