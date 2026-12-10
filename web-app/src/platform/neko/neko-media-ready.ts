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
/** Necessary live-media conditions, not proof of valid target pixels or an atomic input guarantee. */
export function mediaReady(client: NekoClient) {
  const video = client.transport.element;
  const stream = currentStream(client);
  return Boolean(
    video instanceof HTMLVideoElement &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    client.state.video.playable &&
    stream?.active &&
    stream.getVideoTracks().some(track => track.readyState === 'live')
  );
}
function currentStream(client: NekoClient) {
  const element = client.transport.element;
  const source = element instanceof HTMLVideoElement ? element.srcObject : undefined;
  return typeof MediaStream !== 'undefined' && source instanceof MediaStream ? source : undefined;
}
/** Re-evaluate current sources on public state/media/track events, ignoring retired elements and sources. */
export function subscribeMediaChanges(client: NekoClient, changed: () => void) {
  let active = true;
  let element: HTMLElement | null = null;
  let source: MediaStream | undefined;
  let tracks: MediaStreamTrack[] = [];
  let remove: () => void = () => undefined;
  const sync = () => {
    if (!active) return;
    const nextElement = client.transport.element;
    const nextSource = currentStream(client);
    const nextTracks = nextSource?.getVideoTracks() ?? [];
    if (
      element !== nextElement ||
      source !== nextSource ||
      tracks.length !== nextTracks.length ||
      tracks.some((t, i) => t !== nextTracks[i])
    ) {
      remove();
      element = nextElement;
      source = nextSource;
      tracks = nextTracks;
      remove = bindMedia(client, element, source, tracks, sync);
    }
    changed();
  };
  const off = client.store.subscribe(sync);
  sync();
  return () => {
    active = false;
    off();
    remove();
  };
}
function bindMedia(
  client: NekoClient,
  element: HTMLElement | null,
  source: MediaStream | undefined,
  tracks: MediaStreamTrack[],
  sync: () => void
) {
  const removers: (() => void)[] = [];
  const bind = (target: EventTarget | null | undefined, event: string, valid: () => boolean) => {
    const listener = () => {
      if (valid()) sync();
    };
    target?.addEventListener(event, listener);
    removers.push(() => target?.removeEventListener(event, listener));
  };
  const sameElement = () => client.transport.element === element;
  const sameSource = () => sameElement() && currentStream(client) === source;
  for (const event of ['emptied', 'loadedmetadata', 'canplaythrough', 'playing', 'pause'])
    bind(element, event, sameElement);
  for (const event of ['active', 'inactive', 'addtrack', 'removetrack']) bind(source, event, sameSource);
  for (const track of tracks)
    bind(track, 'ended', () => sameSource() && source?.getVideoTracks().includes(track) === true);
  return () => {
    removers.forEach(off => off());
  };
}
