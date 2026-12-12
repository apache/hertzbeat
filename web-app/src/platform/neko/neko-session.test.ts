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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type NekoClient } from '@m1k1o/neko';
import { connectNekoSession } from './neko-session';

const sdk = vi.hoisted(() => ({
  client: undefined as unknown as NekoClient,
  mount: vi.fn(),
  detach: vi.fn(),
  options: vi.fn(),
  authenticate: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  request: vi.fn()
}));
vi.mock('@m1k1o/neko', async importOriginal => {
  const actual = await importOriginal<typeof import('@m1k1o/neko')>();
  return {
    ...actual,
    NekoClient: class {
      constructor(options: unknown) {
        sdk.options(options);
        sdk.client = new actual.NekoClient();
        vi.spyOn(sdk.client, 'authenticate').mockImplementation(sdk.authenticate);
        vi.spyOn(sdk.client, 'connect').mockImplementation(sdk.connect);
        vi.spyOn(sdk.client, 'disconnect').mockImplementation(sdk.disconnect);
        vi.spyOn(sdk.client, 'request').mockImplementation(sdk.request);
        return sdk.client;
      }
    },
    mount: sdk.mount
  };
});

const url = '/api/inspection-workflows/runs/run/browser-workspaces/root/desktop/client';
class LiveTrack extends EventTarget {
  readyState = 'live';
}
class LiveStream extends EventTarget {
  active = true;
  constructor(public tracks = [new LiveTrack()]) {
    super();
  }
  getVideoTracks() {
    return this.tracks;
  }
}
const cleanups: (() => void)[] = [];
beforeEach(() => {
  vi.stubGlobal('MediaStream', LiveStream);
  sdk.mount.mockReturnValue(sdk.detach);
  sdk.authenticate.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanups.splice(0).forEach(stop => stop());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
async function start() {
  const changed = vi.fn();
  const { disconnect: stop, setInteractive } = connectNekoSession(document.createElement('div'), url, changed);
  cleanups.push(stop);
  await Promise.resolve();
  return { changed, stop, setInteractive, client: sdk.client };
}
function ready(client: NekoClient, host: string | null = null, canHost = true) {
  if (!client.transport.element) client.transport.attach(document.createElement('div'));
  Object.defineProperty(client.transport.element, 'readyState', { configurable: true, value: 4 });
  Object.defineProperty(client.transport.element, 'srcObject', {
    configurable: true,
    writable: true,
    value: new LiveStream()
  });
  const state = client.state;
  client.store.setState({
    authenticated: true,
    connection: { ...state.connection, status: 'connected' },
    video: { ...state.video, playable: true },
    session_id: 'self',
    sessions: {
      self: {
        id: 'self',
        profile: {
          name: 'Operator',
          is_admin: false,
          can_login: true,
          can_connect: true,
          can_watch: true,
          can_host: canHost,
          can_share_media: false,
          can_access_clipboard: false,
          sends_inactive_cursor: false,
          can_see_inactive_cursors: false
        },
        state: { is_connected: true, is_watching: true }
      }
    },
    control: { ...state.control, host_id: host }
  });
}

it('keeps authentication pending until the SDK has actually started its connection', async () => {
  sdk.authenticate.mockImplementationOnce(() => new Promise<void>(() => {}));
  const { client, changed } = await start();
  client.store.setState({ connection: { ...client.state.connection, status: 'disconnected' } });
  expect(changed).not.toHaveBeenCalledWith('disconnected');
  expect(changed).toHaveBeenLastCalledWith('connecting');
  client.store.setState({ connection: { ...client.state.connection, status: 'connecting' } });
  client.store.setState({ connection: { ...client.state.connection, status: 'disconnected' } });
  expect(changed).toHaveBeenLastCalledWith('disconnected');
});

it('authenticates through the same-origin cookie proxy without token storage or a token query', async () => {
  const storage = vi.spyOn(Storage.prototype, 'getItem');
  const { client } = await start();
  expect(sdk.options).toHaveBeenCalledWith({ autologin: false, autoconnect: false, autoplay: true });
  expect(client.api.url).toBe(`${location.origin}${url}`);
  expect(sdk.authenticate).toHaveBeenCalledWith();
  expect(sdk.connect).toHaveBeenCalledOnce();
  expect(client.state.connection.token).toBeUndefined();
  expect(storage).not.toHaveBeenCalled();
  expect(sdk.mount).toHaveBeenCalledWith(client, expect.any(HTMLDivElement));
});

it('requests control once only after the authenticated connected member is introduced and permitted', async () => {
  const { client } = await start();
  ready(client, null, false);
  expect(sdk.request).not.toHaveBeenCalled();
  ready(client);
  expect(sdk.request).toHaveBeenCalledOnce();
  client.store.setState({ screen: { ...client.state.screen, size: { width: 1200, height: 700, rate: 30 } } });
  expect(sdk.request).toHaveBeenCalledOnce();
  expect(client.state.control.locked).toBe(true);
  ready(client, 'self');
  expect(client.state.control.locked).toBe(false);
});

it('never requests an occupied desktop and asks again after a reconnect introduces a free host', async () => {
  const { client, changed } = await start();
  ready(client, 'other');
  expect(sdk.request).not.toHaveBeenCalled();
  expect(changed).toHaveBeenLastCalledWith('occupied');
  ready(client);
  expect(sdk.request).toHaveBeenCalledOnce();
  client.store.setState({ connection: { ...client.state.connection, status: 'connecting' } });
  ready(client);
  expect(sdk.request).toHaveBeenCalledTimes(2);
});

it('stops state subscriptions, removes the official overlay and disconnects before release can be reclaimed', async () => {
  const { client, changed, stop } = await start();
  ready(client, 'self');
  stop();
  expect(sdk.detach).toHaveBeenCalledOnce();
  expect(sdk.disconnect).toHaveBeenCalledOnce();
  expect(sdk.detach.mock.invocationCallOrder[0]).toBeLessThan(sdk.disconnect.mock.invocationCallOrder[0]!);
  changed.mockClear();
  ready(client);
  expect(sdk.request).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
  stop();
  expect(sdk.disconnect).toHaveBeenCalledOnce();
});

it('does not connect after a late authentication success when the viewer was unmounted', async () => {
  const changed = vi.fn();
  const { disconnect: stop } = connectNekoSession(document.createElement('div'), url, changed);
  stop();
  await Promise.resolve();
  expect(sdk.connect).not.toHaveBeenCalled();
});

it('surfaces authentication failure without connecting or requesting control', async () => {
  sdk.authenticate.mockRejectedValueOnce(new ApiError(403, 'denied'));
  const { changed } = await start();
  await Promise.resolve();
  expect(sdk.connect).not.toHaveBeenCalled();
  expect(sdk.request).not.toHaveBeenCalled();
  expect(changed).toHaveBeenLastCalledWith('authenticationFailed');
});

it('rejects cross-origin URLs before creating a client', () => {
  const changed = vi.fn();
  const { disconnect: stop } = connectNekoSession(
    document.createElement('div'),
    'https://external.example/desktop?token=private',
    changed
  );
  cleanups.push(stop);
  expect(sdk.options).not.toHaveBeenCalled();
  expect(changed).toHaveBeenLastCalledWith('authenticationFailed');
});

it('locks input during workspace commands without replacing the stream or asking for control again', async () => {
  const { client, setInteractive } = await start();
  ready(client, 'self');
  expect(client.state.control.locked).toBe(false);
  setInteractive(false);
  expect(client.state.control.locked).toBe(true);
  setInteractive(true);
  expect(client.state.control.locked).toBe(false);
  expect(sdk.mount).toHaveBeenCalledOnce();
  expect(sdk.request).not.toHaveBeenCalled();
});

it('disconnects a failed SDK mount and keeps the recording workspace available', async () => {
  sdk.mount.mockImplementationOnce(() => {
    throw new Error('media unavailable');
  });
  const { changed } = await start();
  expect(changed).toHaveBeenLastCalledWith('unavailable');
  expect(sdk.disconnect).toHaveBeenCalledOnce();
  expect(sdk.authenticate).not.toHaveBeenCalled();
});

it('ends a stalled connection with an actionable disconnected state', async () => {
  vi.useFakeTimers();
  try {
    const { changed } = await start();
    await vi.advanceTimersByTimeAsync(15000);
    expect(sdk.disconnect).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenLastCalledWith('disconnected');
  } finally {
    vi.useRealTimers();
  }
});

it('also bounds a stalled reconnect after a working stream was established', async () => {
  vi.useFakeTimers();
  try {
    const { client, changed } = await start();
    ready(client, 'self');
    await vi.advanceTimersByTimeAsync(20000);
    expect(sdk.disconnect).not.toHaveBeenCalled();
    client.store.setState({ connection: { ...client.state.connection, status: 'connecting' } });
    await vi.advanceTimersByTimeAsync(15000);
    expect(sdk.disconnect).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenLastCalledWith('disconnected');
  } finally {
    vi.useRealTimers();
  }
});

it('preserves pre-disconnect deadline diagnostics and ignores events after detach', async () => {
  vi.useFakeTimers();
  const diagnostic = vi.fn();
  try {
    const session = connectNekoSession(document.createElement('div'), url, vi.fn(), undefined, diagnostic);
    cleanups.push(session.disconnect);
    await Promise.resolve();
    const client = sdk.client;
    ready(client, 'self');
    client.store.setState({ video: { ...client.state.video, playable: false, playing: false } });
    client.events.emit(
      'message',
      'signal/provide',
      Object.defineProperty({}, 'sdp', {
        get() {
          throw new Error('payload must not be read');
        }
      })
    );
    await vi.advanceTimersByTimeAsync(15000);
    expect(diagnostic).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reason: 'deadline',
        offerReceived: true,
        videoPlayable: false,
        videoPlaying: false,
        stage: 'playable'
      })
    );
    expect(diagnostic.mock.calls.at(-1)?.[0].timeline.at(-1).event).toBe('deadline');
    const count = diagnostic.mock.calls.length;
    client.events.emit('message', 'signal/offer', { token: 'secret', sdp: 'private' });
    ready(client, 'self');
    expect(diagnostic).toHaveBeenCalledTimes(count);
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('secret');
  } finally {
    vi.useRealTimers();
  }
});

it('reports sanitized authentication rejection without copying raw error messages', async () => {
  sdk.authenticate.mockRejectedValueOnce(new ApiError(403, 'https://host/?token=SECRET_SDP'));
  const diagnostic = vi.fn();
  const session = connectNekoSession(document.createElement('div'), url, vi.fn(), undefined, diagnostic);
  cleanups.push(session.disconnect);
  await Promise.resolve();
  await Promise.resolve();
  expect(diagnostic).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'authRejected', stage: 'auth' }));
  expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('SECRET_SDP');
});

it('locks ended or inactive media despite connected/playable and ignores stale source and element events', async () => {
  const { client, changed } = await start();
  ready(client, 'self');
  expect(client.state.control.locked).toBe(false);
  const video = client.transport.element as HTMLVideoElement;
  const old = video.srcObject as unknown as LiveStream;
  old.tracks[0]!.readyState = 'ended';
  old.tracks[0]!.dispatchEvent(new Event('ended'));
  expect(client.state.control.locked).toBe(true);
  expect(changed).toHaveBeenLastCalledWith('connecting');
  const live = new LiveStream();
  Object.defineProperty(video, 'srcObject', { configurable: true, writable: true, value: live });
  Object.defineProperty(video, 'readyState', { configurable: true, value: 0 });
  video.dispatchEvent(new Event('loadedmetadata'));
  expect(client.state.control.locked).toBe(true);
  Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
  video.dispatchEvent(new Event('canplaythrough'));
  expect(client.state.control.locked).toBe(false);
  old.dispatchEvent(new Event('inactive'));
  expect(client.state.control.locked).toBe(false);
  live.active = false;
  live.dispatchEvent(new Event('inactive'));
  expect(client.state.control.locked).toBe(true);
  ready(client, 'self');
  expect(client.state.control.locked).toBe(false);
  Object.defineProperty(video, 'srcObject', { configurable: true, writable: true, value: null });
  video.dispatchEvent(new Event('emptied'));
  expect(client.state.control.locked).toBe(true);
  client.transport.attach(document.createElement('div'));
  ready(client, 'self');
  expect(client.state.control.locked).toBe(false);
  video.dispatchEvent(new Event('emptied'));
  // SDK's old element listener can clear playable; fail closed rather than trust stale DOM flags.
  expect(client.state.control.locked).toBe(true);
  Object.defineProperty(client.transport.element, 'srcObject', { configurable: true, writable: true, value: null });
  video.dispatchEvent(new Event('canplaythrough'));
  expect(client.state.control.locked).toBe(true);
});

it('starts the unchanged 15s deadline when a connected playable stream ends and releases listeners on stop', async () => {
  vi.useFakeTimers();
  try {
    const { client, stop, changed } = await start();
    ready(client, 'self');
    await vi.advanceTimersByTimeAsync(16000);
    expect(sdk.disconnect).not.toHaveBeenCalled();
    const stream = (client.transport.element as HTMLVideoElement).srcObject as unknown as LiveStream;
    stream.tracks[0]!.readyState = 'ended';
    stream.tracks[0]!.dispatchEvent(new Event('ended'));
    await vi.advanceTimersByTimeAsync(14999);
    expect(sdk.disconnect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(sdk.disconnect).toHaveBeenCalledOnce();
    expect(changed).toHaveBeenLastCalledWith('disconnected');
    const count = changed.mock.calls.length;
    stream.dispatchEvent(new Event('active'));
    stop();
    expect(changed).toHaveBeenCalledTimes(count);
  } finally {
    vi.useRealTimers();
  }
});
