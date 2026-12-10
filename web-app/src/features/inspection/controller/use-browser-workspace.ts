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
import { useCallback, useRef, useState } from 'react';
import { ApiMessageError } from '@/core/http/api-message';
import {
  loadBrowserWorkspaces,
  workspaceRecordingInterrupted,
  workspaceImageRejection,
  workspaceFailureAuthentication,
  workspaceOwnershipLost,
  workspaceTransientFailure,
  workspaceBusyFrameContinues,
  workspaceRecordingContinues,
  workspaceLegacyRecordingDiagnostic,
  workspaceCommandError
} from '../api/browser-workspace-api';
import { browserWorkspaceCommand } from '../api/browser-workspace-api';
import { useWorkspaceCommand, useWorkspaceSession, type WorkspaceSession } from './use-browser-workspace-command';
import { useBrowserWorkspaceDisplay } from './use-browser-workspace-display';
import { useWorkspaceScopes } from './use-workspace-scopes';
import type { WorkspaceAction, WorkspaceReply } from '../model/browser-workspace';

import {
  nextFrameBusy,
  frameBusyRecovered,
  failedCheckpointPage,
  samePageLease,
  type PageStamp,
  type FrameBusy,
  type FrameBusyRef
} from './browser-workspace-frame-recovery';

type WorkspaceOptions = {
  deferTakeFrame?: boolean;
  clientId?: string;
  releaseOnUnmount?: boolean;
  initialScope?: string;
  load?: typeof loadBrowserWorkspaces;
  command?: typeof browserWorkspaceCommand;
};
export function useBrowserWorkspace(runId: string, options: WorkspaceOptions = {}) {
  const [clientId] = useState(() => options.clientId ?? crypto.randomUUID());
  const [held, setHeld] = useState(false);
  const [error, setError] = useState('');
  const [continuity, setContinuity] = useState(0);
  const frameBusyRef = useRef<FrameBusy | false>();
  const display = useBrowserWorkspaceDisplay(setError);
  const session = useWorkspaceSession(runId, clientId, options.command, options.releaseOnUnmount ?? true);
  const { revisionRef } = session;
  const control = { session, frameBusyRef, display, setHeld, setError };
  const failure = useWorkspaceFailure(control, setContinuity);
  const { scopes, scope, approvalScope, setScope } = useWorkspaceScopes(runId, session, failure, options);
  const commands = useWorkspaceCommand({
    ...options,
    runId,
    clientId,
    scope,
    frameId: display.view.frame?.id,
    session,
    begin: action => {
      // Background refresh must not erase a rejected user command before it can be read.
      if (action !== 'frame') {
        frameBusyRef.current = undefined;
        setError('');
      }
      display.begin(action);
    },
    complete: (action, snapshot) => completeWorkspace(action, snapshot, control),
    failure
  });
  const select = (value: string) => {
    revisionRef.current++;
    frameBusyRef.current = undefined;
    setContinuity(value => value + 1);
    setScope(value);
    display.clear();
    setError('');
  };
  return {
    ...display.view,
    ...commands,
    scopes,
    scope,
    approvalScope,
    select,
    held,
    error,
    confirmPageFrame: (frame: PageStamp) => confirmPageFrame(control, scope, frame),
    reportFailure: failure,
    continuity,
    currentDesktop: display.currentDesktop
  };
}
type WorkspaceControl = {
  session: WorkspaceSession;
  frameBusyRef: FrameBusyRef;
  display: ReturnType<typeof useBrowserWorkspaceDisplay>;
  setHeld: (value: boolean) => void;
  setError: React.Dispatch<React.SetStateAction<string>>;
};

function clearFrameBusy({ frameBusyRef, setError }: WorkspaceControl) {
  frameBusyRef.current = undefined;
  setError(current => (current === 'WORKSPACE_BUSY' ? '' : current));
}

function confirmPageFrame(control: WorkspaceControl, scope: string, frame: PageStamp) {
  const busy = control.frameBusyRef.current;
  const { ownedRef, revisionRef } = control.session;
  if (
    busy &&
    'page' in busy &&
    frame.live &&
    ownedRef.current === scope &&
    busy.revision === revisionRef.current &&
    samePageLease(busy.page, frame) &&
    frame.sequence > busy.page.sequence
  )
    clearFrameBusy(control);
}

function completeWorkspace(action: WorkspaceAction, snapshot: WorkspaceReply, context: WorkspaceControl) {
  const {
    session: { ownedRef, revisionRef },
    display,
    setHeld,
    setError
  } = context;
  const continued = recordingContinuation(action, snapshot, display, Boolean(ownedRef.current));
  if (snapshot.error || (snapshot.recordingError && !continued))
    throw new ApiMessageError(snapshot.error ?? snapshot.recordingError ?? 'DISCONNECTED', {
      status: 409,
      data: snapshot
    });
  if (
    frameBusyRecovered(context.frameBusyRef.current, action, snapshot, {
      revision: revisionRef.current,
      owned: Boolean(ownedRef.current),
      desktop: display.currentDesktop()
    })
  )
    clearFrameBusy(context);
  setHeld(Boolean(ownedRef.current));
  display.complete(action, snapshot);
  if (continued) setError(snapshot.recordingError ?? '');
}
function recordingContinuation(
  action: WorkspaceAction,
  snapshot: WorkspaceReply,
  display: ReturnType<typeof useBrowserWorkspaceDisplay>,
  owned: boolean
) {
  if (!owned) return undefined;
  if (['record', 'stop', 'frame'].includes(action) && workspaceRecordingContinues(snapshot, display.currentDesktop()))
    return 'native';
  if (action === 'frame' && workspaceLegacyRecordingDiagnostic(snapshot, display.observedDesktop())) return 'legacy';
  return undefined;
}

function useWorkspaceFailure(
  { session, display: { fail, currentDesktop }, setError, setHeld, frameBusyRef }: WorkspaceControl,
  setContinuity: React.Dispatch<React.SetStateAction<number>>
) {
  const { ownedRef, revisionRef } = session;
  return useCallback(
    (value: unknown, action?: WorkspaceAction) => {
      const desktop = currentDesktop();
      const transient = workspaceTransientFailure(value);
      if (workspaceOwnershipLost(value)) ownedRef.current = '';
      // A retryable poll on the held browser must not invalidate a Stop queued behind it.
      if (!(action === 'frame' && transient && ownedRef.current && workspaceBusyFrameContinues(value, desktop))) {
        revisionRef.current++;
        // A correlated, deferred read does not start a new page connection or approval session.
        if (workspaceRecordingInterrupted(value) && !(action === 'frame' && failedCheckpointPage(value)))
          setContinuity(value => value + 1);
      }
      frameBusyRef.current = nextFrameBusy(frameBusyRef.current, action, value, desktop, revisionRef.current);
      setHeld(Boolean(ownedRef.current));
      const imageRejection = workspaceImageRejection(value);
      setError(imageRejection ?? workspaceCommandError(value));
      if (!transient) fail(imageRejection ?? undefined, workspaceFailureAuthentication(value));
    },
    [ownedRef, revisionRef, fail, setError, setHeld, setContinuity, frameBusyRef, currentDesktop]
  );
}
