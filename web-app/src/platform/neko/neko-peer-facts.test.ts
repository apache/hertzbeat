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
import { NekoClient, type TransportEvents } from '@m1k1o/neko';
import { expect, it, vi } from 'vitest';
import { createNekoTimeline } from './neko-timeline';
it('observes only public peer enums, preserves close-before-state facts, and rejects late/frozen updates', () => {
  const client = new NekoClient({ autoconnect: false, autologin: false });
  let emit: TransportEvents['peer.state'] | undefined;
  const off = vi.fn();
  vi.spyOn(client.transport, 'on').mockImplementation((event, callback) => {
    if (event === 'peer.state') emit = callback as TransportEvents['peer.state'];
    return off;
  });
  const changed = vi.fn();
  const timeline = createNekoTimeline(client, () => 'connecting', changed);
  const state: Parameters<TransportEvents['peer.state']>[0] = {
    generation: 1,
    kind: 'created',
    connectionState: 'new',
    iceConnectionState: 'checking',
    signalingState: 'stable'
  };
  const safe = Object.defineProperties(state, {
    sdp: {
      get() {
        throw new Error('never read SDP');
      }
    },
    token: {
      get() {
        throw new Error('never read token');
      }
    }
  });
  emit!(safe);
  expect(timeline.snapshot().at(-1)).toMatchObject({
    event: 'peer/created',
    peerGeneration: 1,
    peerConnection: 'new',
    peerIce: 'checking',
    peerSignaling: 'stable'
  });
  emit!({ ...state, kind: 'closed', connectionState: 'failed' });
  expect(timeline.snapshot().at(-1)).toMatchObject({
    event: 'peer/closed',
    peerConnection: 'failed',
    peerIce: 'checking'
  });
  emit!({ ...state, generation: 2, kind: 'created' });
  const count = changed.mock.calls.length;
  emit!({ ...state, kind: 'changed', connectionState: 'connected' });
  expect(changed).toHaveBeenCalledTimes(count);
  emit!({ ...state, generation: NaN });
  emit!({ ...state, generation: Number.MAX_SAFE_INTEGER + 1 });
  expect(changed).toHaveBeenCalledTimes(count);
  emit!({
    ...state,
    generation: 2,
    kind: 'changed',
    connectionState: 'SECRET',
    iceConnectionState: 'PRIVATE',
    signalingState: 'TOKEN'
  } as unknown as Parameters<TransportEvents['peer.state']>[0]);
  expect(timeline.snapshot().at(-1)).toMatchObject({
    peerConnection: 'unknown',
    peerIce: 'unknown',
    peerSignaling: 'unknown'
  });
  timeline.freeze('deadline');
  const frozen = timeline.snapshot();
  const frozenCount = changed.mock.calls.length;
  emit!({ ...state, generation: 3 });
  expect(changed).toHaveBeenCalledTimes(frozenCount);
  expect(timeline.snapshot()).toEqual(frozen);
  expect(JSON.stringify(frozen)).not.toMatch(/SECRET|PRIVATE|TOKEN|sdp|token/);
  timeline.dispose();
  expect(off).toHaveBeenCalledOnce();
  emit!({ ...state, generation: 4 });
  expect(timeline.snapshot()).toEqual(frozen);
});
