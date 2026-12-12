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
import { createNekoTimeline, type NekoTimelineEntry } from './neko-timeline';
import { selectSession, type NekoClient } from '@m1k1o/neko';
export type NekoStage = 'auth' | 'session' | 'offer' | 'transport' | 'playable' | 'playing';
export type NekoDiagnosticReason = 'pending' | 'deadline' | 'authRejected' | 'authFailed' | 'closed' | 'mountFailed';
export type NekoDiagnostic = {
  timeline?: readonly NekoTimelineEntry[];
  dropped?: number;
  stage: NekoStage;
  reason: NekoDiagnosticReason;
  authenticated: boolean;
  sessionConnected: boolean;
  offerReceived: boolean;
  clientConnection: 'disconnected' | 'connecting' | 'connected';
  transport: 'unknown' | 'disconnected' | 'connecting' | 'connected' | 'unavailable';
  videoPlayable: boolean;
  videoPlaying: boolean;
};
const stages: NekoStage[] = ['auth', 'session', 'offer', 'transport', 'playable', 'playing'];
/** Fixed-schema in-memory facts only. Never serialize SDK state, payloads, URLs or errors. */
export function observeNekoDiagnostics(client: NekoClient, changed: (value: NekoDiagnostic) => void) {
  let active = true;
  let final = false;
  const value = initialDiagnostics();
  const emit = () => {
    if (active) changed({ ...value, timeline: timeline.snapshot(), dropped: timeline.dropped() });
  };
  const timeline = createNekoTimeline(client, () => value.transport, emit);
  const advance = (stage: NekoStage) => {
    if (stages.indexOf(stage) > stages.indexOf(value.stage)) value.stage = stage;
  };
  const sync = () => {
    if (!active || final) return;
    syncFacts(client, value, advance);
    timeline.record('state');
    emit();
  };
  const finish = (reason: NekoDiagnosticReason) => {
    if (!active || final) return;
    sync();
    value.reason = reason;
    if (reason !== 'pending') timeline.freeze(reason);
    final = true;
    emit();
  };
  const off = [
    client.store.subscribe(sync),
    client.events.on('message', (event: string) => {
      if (!active || final || !isMediaSignal(event)) return;
      markOffer(event, value, advance);
      timeline.record(event);
      emit();
    }),
    client.transport.on('state', state => {
      if (!active || final) return;
      value.transport = ['disconnected', 'connecting', 'connected', 'unavailable'].includes(state.status)
        ? state.status
        : 'unknown';
      if (state.status === 'connected') advance('transport');
      sync();
    }),
    client.events.on('connection.closed', () => finish('closed'))
  ];
  sync();
  return {
    finish,
    authenticated: () => {
      if (active && !final) {
        value.authenticated = true;
        emit();
      }
    },
    dispose: () => {
      active = false;
      timeline.dispose();
      off.forEach(unsubscribe => unsubscribe());
    }
  };
}

function syncFacts(client: NekoClient, value: NekoDiagnostic, advance: (stage: NekoStage) => void) {
  const state = client.state;
  value.authenticated ||= Boolean(state.authenticated);
  value.clientConnection = ['connecting', 'connected'].includes(state.connection.status)
    ? state.connection.status
    : 'disconnected';
  value.sessionConnected = Boolean(selectSession(state)?.state.is_connected);
  value.videoPlayable = Boolean(state.video.playable);
  value.videoPlaying = Boolean(state.video.playing);
  if (selectSession(state)) advance('session');
  if (value.videoPlayable) advance('playable');
  if (value.videoPlaying) advance('playing');
}

function initialDiagnostics(): NekoDiagnostic {
  return {
    stage: 'auth',
    reason: 'pending',
    authenticated: false,
    sessionConnected: false,
    offerReceived: false,
    clientConnection: 'disconnected',
    transport: 'unknown',
    videoPlayable: false,
    videoPlaying: false
  };
}

function isMediaSignal(event: string): event is 'signal/provide' | 'signal/offer' | 'signal/restart' | 'signal/close' {
  return (
    event === 'signal/provide' || event === 'signal/offer' || event === 'signal/restart' || event === 'signal/close'
  );
}

function markOffer(event: string, value: NekoDiagnostic, advance: (stage: NekoStage) => void) {
  if (event === 'signal/provide' || event === 'signal/offer') {
    value.offerReceived = true;
    advance('offer');
  }
}
