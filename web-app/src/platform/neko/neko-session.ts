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
import { mediaReady, subscribeMediaChanges } from './neko-media-ready';
import { observeNekoDiagnostics, type NekoDiagnostic } from './neko-diagnostics';
import { ApiError, mount, NekoClient, selectControlling, selectSession, type State } from '@m1k1o/neko';

export type NekoViewerStatus =
  'connecting' | 'controlling' | 'occupied' | 'readOnly' | 'disconnected' | 'authenticationFailed' | 'unavailable';
export type NekoSession = { disconnect: () => void; setInteractive: (enabled: boolean) => void };

export function connectNekoSession(
  element: HTMLElement,
  serverUrl: string,
  changed: (status: NekoViewerStatus) => void,
  attachDesktop?: (disconnect: () => void) => () => void,
  diagnosticChanged: (diagnostic: NekoDiagnostic) => void = () => undefined
): NekoSession {
  const url = sameOriginServerUrl(serverUrl);
  if (!url) {
    changed('authenticationFailed');
    return { disconnect: () => undefined, setInteractive: () => undefined };
  }
  const client = new NekoClient({ autologin: false, autoconnect: false, autoplay: true });
  client.setUrl(url);
  client.lock();
  const diagnostics = observeNekoDiagnostics(client, diagnosticChanged);
  let stopped = false;
  let interactive = true;
  const sync = controlSession(client, changed, () => interactive);
  const unsubscribe = subscribeMediaChanges(client, sync);
  const detach = mountViewer(client, element, unsubscribe, diagnostics, changed);
  if (!detach) return { disconnect: () => undefined, setInteractive: () => undefined };
  let unregister: () => void = () => undefined;
  let cancelDeadline: () => void = () => undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    diagnostics.dispose();
    cancelDeadline();
    unsubscribe();
    unregister();
    detach();
    client.disconnect();
  };
  unregister = attachDesktop?.(stop) ?? unregister;
  changed('connecting');
  cancelDeadline = connectionDeadline(client, () => {
    diagnostics.finish('deadline');
    stop();
    changed('disconnected');
  });
  authenticate(client, () => !stopped, stop, changed, diagnostics);
  return {
    disconnect: stop,
    setInteractive: enabled => {
      if (stopped) return;
      interactive = enabled;
      sync();
    }
  };
}

function authenticate(
  client: NekoClient,
  active: () => boolean,
  stop: () => void,
  changed: (status: NekoViewerStatus) => void,
  diagnostics: ReturnType<typeof observeNekoDiagnostics>
) {
  void client
    .authenticate()
    .then(() => {
      if (active()) {
        diagnostics.authenticated();
        client.connect();
      }
    })
    .catch((error: unknown) => {
      if (!active()) return;
      diagnostics.finish(
        error instanceof ApiError && [401, 403].includes(error.status) ? 'authRejected' : 'authFailed'
      );
      stop();
      changed(error instanceof ApiError && [401, 403].includes(error.status) ? 'authenticationFailed' : 'disconnected');
    });
}

function connectionDeadline(client: NekoClient, expired: () => void) {
  let timer: number | undefined;
  const sync = () => {
    const state = client.state;
    if (
      state.authenticated &&
      state.connection.status === 'connected' &&
      selectSession(state)?.state.is_connected &&
      mediaReady(client)
    ) {
      window.clearTimeout(timer);
      timer = undefined;
    } else if (timer === undefined) timer = window.setTimeout(expired, 15000);
  };
  const unsubscribe = subscribeMediaChanges(client, sync);
  sync();
  return () => {
    window.clearTimeout(timer);
    unsubscribe();
  };
}

function sameOriginServerUrl(serverUrl: string) {
  try {
    const url = new URL(serverUrl, location.href);
    if (url.origin !== location.origin || url.search || url.hash || url.username || url.password) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function controlSession(client: NekoClient, changed: (status: NekoViewerStatus) => void, interactive: () => boolean) {
  let requested = false;
  // The SDK starts in "disconnected" while the initial authentication request is pending.
  let connectionStarted = false;
  return () => {
    const state = client.state;
    if (state.connection.status !== 'disconnected') connectionStarted = true;
    const ready = mayControl(state);
    syncInput(client, ready && interactive());
    if (!ready || state.control.host_id) requested = false;
    if (ready && !state.control.host_id && !requested) {
      requested = true;
      client.request();
    }
    changed(connectionStarted ? viewerStatus(client) : 'connecting');
  };
}

function mayControl(state: State) {
  const session = selectSession(state);
  return Boolean(
    state.authenticated &&
    state.connection.status === 'connected' &&
    session?.state.is_connected &&
    session.profile.can_host
  );
}

function syncInput(client: NekoClient, allowed: boolean) {
  const locked = !(allowed && selectControlling(client.state) && mediaReady(client));
  if (client.state.control.locked === locked) return;
  if (locked) client.lock();
  else client.unlock();
}

function viewerStatus(client: NekoClient): NekoViewerStatus {
  const state = client.state;
  const session = selectSession(state);
  if (state.connection.status === 'disconnected') return 'disconnected';
  if (state.connection.status !== 'connected' || !session?.state.is_connected) return 'connecting';
  if (!mediaReady(client)) return 'connecting';
  if (!session.profile.can_host) return 'readOnly';
  if (state.control.host_id && state.control.host_id !== state.session_id) return 'occupied';
  return selectControlling(state) ? 'controlling' : 'connecting';
}

function mountViewer(
  client: NekoClient,
  element: HTMLElement,
  unsubscribe: () => void,
  diagnostics: ReturnType<typeof observeNekoDiagnostics>,
  changed: (status: NekoViewerStatus) => void
) {
  try {
    return mount(client, element);
  } catch {
    diagnostics.finish('mountFailed');
    diagnostics.dispose();
    unsubscribe();
    client.disconnect();
    element.replaceChildren();
    changed('unavailable');
    return undefined;
  }
}
