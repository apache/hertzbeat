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
import { type TransportState, NekoClient } from '@m1k1o/neko';
import { expect, it, vi } from 'vitest';
import { observeNekoDiagnostics } from './neko-diagnostics';
it('distinguishes playable and playing, freezes final facts, and never retains message payload', () => {
  const client = new NekoClient({ autoconnect: false, autologin: false });
  const changed = vi.fn();
  const diagnostic = observeNekoDiagnostics(client, changed);
  diagnostic.authenticated();
  client.events.emit(
    'message',
    'signal/offer',
    Object.defineProperty({}, 'sdp', {
      get() {
        throw new Error('never inspect');
      }
    })
  );
  client.store.setState({ video: { ...client.state.video, playable: true, playing: false } });
  expect(changed).toHaveBeenLastCalledWith(
    expect.objectContaining({ stage: 'playable', videoPlayable: true, videoPlaying: false })
  );
  client.store.setState({ video: { ...client.state.video, playing: true } });
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ stage: 'playing', videoPlaying: true }));
  diagnostic.finish('deadline');
  const count = changed.mock.calls.length;
  client.store.setState({ video: { ...client.state.video, playable: false, playing: false } });
  client.events.emit('message', 'private-event', { token: 'never-copy', url: 'SECRET', sdp: 'SECRET' });
  expect(changed).toHaveBeenCalledTimes(count);
  expect(JSON.stringify(changed.mock.calls)).not.toMatch(/SECRET|never-copy/);
  diagnostic.dispose();
  diagnostic.authenticated();
  expect(changed).toHaveBeenCalledTimes(count);
});

it('keeps media unavailable separate from a proven transport connection', () => {
  const client = new NekoClient({ autoconnect: false, autologin: false });
  let update: ((state: TransportState) => void) | undefined;
  const off = vi.fn();
  vi.spyOn(client.transport, 'on').mockImplementation((event, callback) => {
    if (event === 'state') update = callback as (state: TransportState) => void;
    return off;
  });
  const changed = vi.fn();
  const diagnostic = observeNekoDiagnostics(client, changed);
  update!({
    status: 'unavailable',
    size: { width: 0, height: 0 },
    video: { playable: false, playing: false, volume: 1, muted: false, mutedByAutoplay: false }
  });
  expect(changed).toHaveBeenLastCalledWith(
    expect.objectContaining({ stage: 'auth', transport: 'unavailable', videoPlayable: false })
  );
  diagnostic.dispose();
  expect(off).toHaveBeenCalledTimes(2);
  const count = changed.mock.calls.length;
  update!({
    status: 'connected',
    size: { width: 0, height: 0 },
    video: { playable: true, playing: true, volume: 1, muted: false, mutedByAutoplay: false }
  });
  expect(changed).toHaveBeenCalledTimes(count);
});

it('records four exact signal kinds without payload access or changing close/restart stage semantics', () => {
  const client = new NekoClient({ autoconnect: false, autologin: false });
  const changed = vi.fn();
  const diagnostic = observeNekoDiagnostics(client, changed);
  const payload = new Proxy(
    {},
    {
      get() {
        throw new Error('payload must not be inspected');
      }
    }
  );
  for (const event of ['signal/close', 'signal/restart']) {
    client.events.emit('message', event, payload);
    expect(changed.mock.lastCall![0]).toMatchObject({ stage: 'auth', offerReceived: false });
    expect(changed.mock.lastCall![0].timeline.at(-1).event).toBe(event);
  }
  for (const event of ['signal/provide', 'signal/offer']) {
    client.events.emit('message', event, payload);
    expect(changed.mock.lastCall![0]).toMatchObject({ stage: 'offer', offerReceived: true });
    expect(changed.mock.lastCall![0].timeline.at(-1).event).toBe(event);
  }
  const count = changed.mock.calls.length;
  client.events.emit('message', 'signal/candidate', payload);
  expect(changed).toHaveBeenCalledTimes(count);
  diagnostic.finish('deadline');
  const frozenCount = changed.mock.calls.length;
  client.events.emit('message', 'signal/provide', payload);
  expect(changed).toHaveBeenCalledTimes(frozenCount);
  diagnostic.dispose();
});
