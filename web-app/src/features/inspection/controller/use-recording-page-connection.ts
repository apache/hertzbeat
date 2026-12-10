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
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ApiMessageError } from '@/core/http/api-message';
import { recordingPageCommand } from '../api/recording-page-api';
import {
  credentialFormSurface,
  type RecordingPageFrame,
  type RecordingPageState,
  type RecordingPageView
} from '../model/recording-page-protocol';
import { RecordingPageSession } from './recording-page-session';
import { observeCheckpoint, type PageStamp } from './browser-workspace-frame-recovery';

type Binding = { id: string; clientId: string; scope: string };
type Snapshot = {
  binding: Binding;
  session: RecordingPageSession;
  state: RecordingPageState;
  checkpoint: PageStamp | undefined;
  credentialTarget: symbol | undefined;
  credential: ReturnType<typeof pageCredential>;
  credentialSurface: RecordingPageView['credentialSurface'];
};

export function useRecordingPageConnection(
  binding: Binding | undefined,
  target: string,
  permitted: () => boolean,
  fenced: (error: ApiMessageError) => void
) {
  // A return to the same origin still requires a new view and a fresh operator choice.
  const credentialTarget = useMemo(() => (target ? Symbol(target) : undefined), [target]);
  const guard = useRef({ permitted, fenced, credentialTarget });
  useLayoutEffect(() => {
    guard.current = { permitted, fenced, credentialTarget };
  });
  const active = useRef<RecordingPageSession>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useLayoutEffect(() => {
    if (!binding) return;
    const { id, clientId, scope } = binding;
    const connection = Symbol();
    let viewTarget: symbol | undefined;
    const session: RecordingPageSession = new RecordingPageSession(
      async (request, signal) => {
        try {
          const targetAtRequest = guard.current.credentialTarget;
          const reply = await recordingPageCommand(id, clientId, scope, request, signal);
          if (request.action === 'view') viewTarget = targetAtRequest;
          return reply;
        } catch (error) {
          if (!signal.aborted && error instanceof ApiMessageError && error.message === 'RECORDING_DOCUMENT_CONFLICT')
            guard.current.fenced(error);
          throw error;
        }
      },
      state => {
        const targetAtReceipt = viewTarget;
        const credential = pageCredential(state, session, () => guard.current.credentialTarget === targetAtReceipt);
        const next = { binding, state, session, credentialTarget: targetAtReceipt, credential };
        setSnapshot(previous => observedSnapshot(next, previous, connection));
      },
      () => guard.current.permitted()
    );
    active.current = session;
    const disconnect = watchPage(session);
    return () => {
      active.current = undefined;
      disconnect();
    };
  }, [binding]);
  const current = snapshot?.binding === binding ? snapshot : undefined;
  const selected = credentialTarget && current?.credentialTarget === credentialTarget ? current : undefined;
  return {
    active,
    current,
    checkpoint: current?.checkpoint,
    credentialSurface: selected?.credentialSurface,
    credential: selected?.credential
  };
}

function observedSnapshot(
  next: Omit<Snapshot, 'credentialSurface' | 'checkpoint'>,
  previous: Snapshot | undefined,
  connection: symbol
): Snapshot {
  const sameTarget = previous?.session === next.session && previous.credentialTarget === next.credentialTarget;
  return {
    ...next,
    credentialSurface: credentialFormSurface(next.state, sameTarget ? previous.credentialSurface : undefined),
    checkpoint: observeCheckpoint(next.state, connection, previous?.checkpoint)
  };
}

function pageCredential(state: RecordingPageState, session: RecordingPageSession, sameTarget: () => boolean) {
  if (state.status !== 'live' || !state.frame.credentialFillSupported) return;
  const { frame } = state;
  return (task: (frame: RecordingPageFrame) => Promise<void>) =>
    session.credential(frame, () => {
      if (!sameTarget()) throw new Error('inspection.recorder.fill.STALE');
      return task(frame);
    });
}

function watchPage(session: RecordingPageSession) {
  session.view();
  const timer = window.setInterval(() => session.view(), 450);
  const visibility = () => {
    if (document.hidden) session.suspend();
    else session.view();
  };
  document.addEventListener('visibilitychange', visibility);
  return () => {
    session.close();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', visibility);
  };
}
