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
export type StreamEvent = 'track/ended' | 'track/mute' | 'track/unmute';
/** Only aggregate public facts. Never read track IDs, labels, settings or media content. */
export function observeStreamFacts(current: () => unknown, changed: (event: StreamEvent) => void) {
  let source: MediaStream | undefined;
  let tracks: MediaStreamTrack[] = [];
  let remove: () => void = () => undefined;
  const refresh = () => {
    const candidate = current();
    const next = typeof MediaStream !== 'undefined' && candidate instanceof MediaStream ? candidate : undefined;
    const nextTracks = next?.getVideoTracks().slice(0, 16) ?? [];
    if (source === next && tracks.length === nextTracks.length && tracks.every((track, i) => track === nextTracks[i]))
      return;
    remove();
    source = next;
    tracks = nextTracks;
    const attached = source;
    const offs = tracks.flatMap(track =>
      ['ended', 'mute', 'unmute'].map(event => {
        const listener = () => {
          if (current() === attached && attached?.getVideoTracks().includes(track))
            changed(`track/${event}` as StreamEvent);
        };
        track.addEventListener(event, listener);
        return () => track.removeEventListener(event, listener);
      })
    );
    remove = () => offs.forEach(off => off());
  };
  return {
    facts: () => {
      refresh();
      return {
        streamKnown: Boolean(source),
        streamActive: Boolean(source?.active),
        videoTracks: tracks.length,
        liveVideoTracks: tracks.filter(track => track.readyState === 'live').length,
        endedVideoTracks: tracks.filter(track => track.readyState === 'ended').length,
        mutedVideoTracks: tracks.filter(track => track.muted === true).length
      };
    },
    dispose: () => {
      remove();
      source = undefined;
      tracks = [];
    }
  };
}
