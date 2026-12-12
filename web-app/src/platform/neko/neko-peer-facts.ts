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
import type { NekoClient } from '@m1k1o/neko';
export type PeerEvent = 'peer/created' | 'peer/changed' | 'peer/closed';
const connection = ['new', 'connecting', 'connected', 'disconnected', 'failed', 'closed'] as const;
const ice = ['new', 'checking', 'connected', 'completed', 'disconnected', 'failed', 'closed'] as const;
const signaling = [
  'stable',
  'have-local-offer',
  'have-remote-offer',
  'have-local-pranswer',
  'have-remote-pranswer',
  'closed'
] as const;
export type PeerFacts = {
  peerGeneration: number;
  peerConnection: (typeof connection)[number] | 'unknown';
  peerIce: (typeof ice)[number] | 'unknown';
  peerSignaling: (typeof signaling)[number] | 'unknown';
};
/** Observe the SDK public fixed-schema event, never a private peer or wire payload. */
export function observePeerFacts(client: NekoClient, active: () => boolean, changed: (event: PeerEvent) => void) {
  let facts: PeerFacts = { peerGeneration: 0, peerConnection: 'unknown', peerIce: 'unknown', peerSignaling: 'unknown' };
  let disposed = false;
  const off = client.transport.on('peer.state', state => {
    if (disposed || !active()) return;
    if (!Number.isSafeInteger(state.generation) || state.generation < 1 || state.generation < facts.peerGeneration)
      return;
    if (state.kind !== 'created' && state.kind !== 'changed' && state.kind !== 'closed') return;
    facts = {
      peerGeneration: state.generation,
      peerConnection: allowed(state.connectionState, connection),
      peerIce: allowed(state.iceConnectionState, ice),
      peerSignaling: allowed(state.signalingState, signaling)
    };
    changed(`peer/${state.kind}`);
  });
  return {
    facts: () => ({ ...facts }),
    dispose: () => {
      disposed = true;
      off();
    }
  };
}
function allowed<T extends string>(value: unknown, values: readonly T[]): T | 'unknown' {
  return typeof value === 'string' && values.includes(value as T) ? (value as T) : 'unknown';
}
