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
import { NekoClient } from '@m1k1o/neko';
import { expect, it, vi } from 'vitest';
import { createNekoTimeline } from './neko-timeline';
it('records bounded ordered media facts without source contents and freezes the final event', () => {
  const client = new NekoClient({ autoconnect: false, autologin: false });
  const detach = client.transport.attach(document.createElement('div'));
  const changed = vi.fn();
  const timeline = createNekoTimeline(client, () => 'connecting', changed);
  timeline.record('state');
  const video = client.transport.element as HTMLVideoElement;
  Object.defineProperty(video, 'srcObject', {
    configurable: true,
    value: { token: 'SECRET', url: 'PRIVATE', sdp: 'SDP' }
  });
  video.dispatchEvent(new Event('playing'));
  expect(timeline.snapshot().at(-1)).toMatchObject({
    event: 'playing',
    hasSource: true,
    sourceGenerationObserved: 1,
    playing: true,
    playable: false
  });
  video.dispatchEvent(new Event('emptied'));
  expect(timeline.snapshot().at(-1)).toMatchObject({ event: 'emptied', playing: false, playable: false });
  for (let i = 0; i < 50; i++) video.dispatchEvent(new Event('pause'));
  expect(timeline.snapshot()).toHaveLength(32);
  expect(timeline.dropped()).toBeGreaterThan(0);
  timeline.freeze('deadline');
  const final = timeline.snapshot();
  const count = changed.mock.calls.length;
  video.dispatchEvent(new Event('playing'));
  expect(changed).toHaveBeenCalledTimes(count);
  expect(timeline.snapshot()).toEqual(final);
  expect(final.at(-1)?.event).toBe('deadline');
  expect(JSON.stringify(final)).not.toMatch(/SECRET|PRIVATE|SDP|token|url|sdp/);
  expect(final.every((row, i) => i === 0 || row.seq > final[i - 1]!.seq)).toBe(true);
  timeline.dispose();
  detach();
});
it('filters events from a replaced public video element and releases listeners on dispose', () => {
  const client = new NekoClient({ autoconnect: false, autologin: false });
  const oldDetach = client.transport.attach(document.createElement('div'));
  const old = client.transport.element!;
  const changed = vi.fn();
  const timeline = createNekoTimeline(client, () => 'connecting', changed);
  timeline.record('state');
  const newDetach = client.transport.attach(document.createElement('div'));
  timeline.record('state');
  const generation = timeline.snapshot().at(-1)!.elementGeneration;
  const count = changed.mock.calls.length;
  old.dispatchEvent(new Event('pause'));
  expect(changed).toHaveBeenCalledTimes(count);
  client.transport.element!.dispatchEvent(new Event('play'));
  expect(timeline.snapshot().at(-1)).toMatchObject({ elementGeneration: generation, event: 'play' });
  timeline.dispose();
  const after = changed.mock.calls.length;
  client.transport.element!.dispatchEvent(new Event('play'));
  expect(changed).toHaveBeenCalledTimes(after);
  oldDetach();
  newDetach();
});

it('samples bounded public stream facts and excludes old-source and frozen track events', () => {
  class Track extends EventTarget {
    readyState = 'live';
    muted = false;
    get id() {
      throw new Error('private id');
    }
    get label() {
      throw new Error('private label');
    }
  }
  class Stream {
    active = true;
    constructor(public tracks: Track[]) {}
    getVideoTracks() {
      return this.tracks;
    }
  }
  vi.stubGlobal('MediaStream', Stream);
  const client = new NekoClient({ autoconnect: false, autologin: false });
  const detach = client.transport.attach(document.createElement('div'));
  const video = client.transport.element as HTMLVideoElement;
  const changed = vi.fn();
  const timeline = createNekoTimeline(client, () => 'connecting', changed);
  const track = new Track();
  const source = new Stream([track]);
  Object.defineProperty(video, 'srcObject', { configurable: true, writable: true, value: source });
  try {
    timeline.record('state');
    expect(timeline.snapshot().at(-1)).toMatchObject({
      streamKnown: true,
      streamActive: true,
      videoTracks: 1,
      liveVideoTracks: 1,
      endedVideoTracks: 0
    });
    track.readyState = 'ended';
    source.active = false;
    track.dispatchEvent(new Event('ended'));
    expect(timeline.snapshot().at(-1)).toMatchObject({
      event: 'track/ended',
      streamActive: false,
      liveVideoTracks: 0,
      endedVideoTracks: 1
    });
    const next = new Track();
    Object.defineProperty(video, 'srcObject', { configurable: true, writable: true, value: new Stream([next]) });
    const before = changed.mock.calls.length;
    track.dispatchEvent(new Event('mute'));
    expect(changed).toHaveBeenCalledTimes(before);
    timeline.record('state');
    next.muted = true;
    next.dispatchEvent(new Event('mute'));
    expect(timeline.snapshot().at(-1)).toMatchObject({ event: 'track/mute', mutedVideoTracks: 1 });
    next.muted = false;
    next.dispatchEvent(new Event('unmute'));
    expect(timeline.snapshot().at(-1)).toMatchObject({ event: 'track/unmute', mutedVideoTracks: 0 });
    Object.defineProperty(video, 'srcObject', {
      configurable: true,
      value: new Stream(Array.from({ length: 25 }, () => new Track()))
    });
    timeline.record('state');
    expect(timeline.snapshot().at(-1)).toMatchObject({ videoTracks: 16, liveVideoTracks: 16 });
    const currentTrack = (video.srcObject as unknown as Stream).tracks[0]!;
    timeline.freeze('deadline');
    const frozen = timeline.snapshot();
    const frozenCallbacks = changed.mock.calls.length;
    currentTrack.dispatchEvent(new Event('ended'));
    expect(changed).toHaveBeenCalledTimes(frozenCallbacks);
    expect(timeline.snapshot()).toEqual(frozen);
    expect(JSON.stringify(frozen)).not.toMatch(/private id|private label/);
  } finally {
    timeline.dispose();
    detach();
    vi.unstubAllGlobals();
  }
});
