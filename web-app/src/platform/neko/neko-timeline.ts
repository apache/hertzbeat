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
import { selectSession, type NekoClient } from '@m1k1o/neko';
import { observeStreamFacts, type StreamEvent } from './neko-stream-facts';
import { observePeerFacts, type PeerEvent, type PeerFacts } from './neko-peer-facts';
const mediaEvents = [
  'play',
  'playing',
  'canplaythrough',
  'emptied',
  'pause',
  'waiting',
  'loadedmetadata',
  'resize'
] as const;
export type NekoTimelineEvent =
  | (typeof mediaEvents)[number]
  | StreamEvent
  | PeerEvent
  | 'state'
  | 'signal/provide'
  | 'signal/offer'
  | 'signal/restart'
  | 'signal/close'
  | 'deadline'
  | 'closed'
  | 'authRejected'
  | 'authFailed'
  | 'mountFailed';
export type NekoTimelineEntry = PeerFacts & {
  seq: number;
  elapsedMs: number;
  event: NekoTimelineEvent;
  elementGeneration: number;
  sourceGenerationObserved: number;
  hasVideoDimensions: boolean;
  streamKnown: boolean;
  streamActive: boolean;
  videoTracks: number;
  liveVideoTracks: number;
  endedVideoTracks: number;
  mutedVideoTracks: number;
  hasSource: boolean;
  readyState: number;
  networkState: number;
  paused: boolean;
  authenticated: boolean;
  sessionConnected: boolean;
  playable: boolean;
  playing: boolean;
  transport: 'unknown' | 'disconnected' | 'connecting' | 'connected' | 'unavailable';
};
/** Bounded diagnostic facts only: source object identity is retained locally, never copied into entries. */
export function createNekoTimeline(
  client: NekoClient,
  transport: () => NekoTimelineEntry['transport'],
  changed: () => void
) {
  const started = performance.now();
  const entries: NekoTimelineEntry[] = [];
  let disposed = false,
    frozen = false,
    seq = 0,
    dropped = 0;
  let previous = '';
  const peer = observePeerFacts(
    client,
    () => !disposed && !frozen,
    event => {
      record(event);
      changed();
    }
  );
  const media = observeMediaElement(
    () => client.transport.element,
    event => {
      if (disposed || frozen) return;
      record(event);
      changed();
    }
  );
  const record = (event: NekoTimelineEvent) => {
    if (disposed || frozen) return;
    const facts = timelineFacts(client, event, media, peer, transport());
    const signature = JSON.stringify(facts);
    if (event === 'state' && signature === previous) return;
    previous = signature;
    entries.push({
      ...facts,
      seq: (seq = Math.min(seq + 1, 1000000)),
      elapsedMs: Math.min(3600000, Math.max(0, Math.round(performance.now() - started)))
    });
    if (entries.length > 32) {
      entries.shift();
      dropped = Math.min(dropped + 1, 1000000);
    }
  };
  return {
    record,
    freeze: (event: NekoTimelineEvent) => {
      record(event);
      frozen = true;
    },
    snapshot: () => entries.map(entry => ({ ...entry })),
    dropped: () => dropped,
    dispose: () => {
      disposed = true;
      media.dispose();
      peer.dispose();
    }
  };
}

function observeMediaElement(
  current: () => HTMLElement | null,
  changed: (event: (typeof mediaEvents)[number] | StreamEvent) => void
) {
  let video: HTMLVideoElement | undefined,
    source: unknown = null;
  let elementGeneration = 0,
    sourceGenerationObserved = 0;
  let remove: () => void = () => undefined;
  const stream = observeStreamFacts(() => (current() as HTMLVideoElement | null)?.srcObject, changed);
  const bind = () => {
    const element = current();
    const next = element instanceof HTMLVideoElement ? element : undefined;
    if (next === video) return;
    remove();
    video = next;
    elementGeneration = Math.min(elementGeneration + 1, 1000000);
    source = null;
    const attached = video;
    const listeners = mediaEvents.map(event => {
      const listener = () => {
        if (current() === attached) changed(event);
      };
      attached?.addEventListener(event, listener);
      return () => attached?.removeEventListener(event, listener);
    });
    remove = () => {
      listeners.forEach(off => off());
    };
  };
  return {
    facts: () => {
      bind();
      const observed = video?.srcObject ?? null;
      if (observed !== source) {
        source = observed;
        sourceGenerationObserved = Math.min(sourceGenerationObserved + 1, 1000000);
      }
      return {
        ...stream.facts(),
        elementGeneration,
        sourceGenerationObserved,
        hasVideoDimensions: Boolean(video && video.videoWidth > 0 && video.videoHeight > 0),
        hasSource: Boolean(observed),
        readyState: mediaState(video?.readyState, 4),
        networkState: mediaState(video?.networkState, 3),
        paused: Boolean(video?.paused)
      };
    },
    dispose: () => {
      remove();
      stream.dispose();
      video = undefined;
      source = undefined;
    }
  };
}
function mediaState(value: number | undefined, max: number) {
  return Number.isInteger(value) && value !== undefined && value >= 0 && value <= max ? value : -1;
}

function timelineFacts(
  client: NekoClient,
  event: NekoTimelineEvent,
  media: ReturnType<typeof observeMediaElement>,
  peer: ReturnType<typeof observePeerFacts>,
  transport: NekoTimelineEntry['transport']
) {
  const state = client.state;
  return {
    event,
    ...media.facts(),
    ...peer.facts(),
    authenticated: Boolean(state.authenticated),
    sessionConnected: Boolean(selectSession(state)?.state.is_connected),
    playable: Boolean(state.video.playable),
    playing: Boolean(state.video.playing),
    transport
  };
}
