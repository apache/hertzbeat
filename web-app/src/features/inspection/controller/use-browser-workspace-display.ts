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
import { useCallback, useEffect, useRef, useState } from 'react';
import { sameWorkspaceDesktop, workspaceRecordingContinues } from '../api/browser-workspace-api';
import type {
  BrowserWorkspaceView,
  WorkspaceAction,
  WorkspaceAuthentication,
  WorkspaceDesktop,
  WorkspaceFrame,
  WorkspaceReply
} from '../model/browser-workspace';

export function useBrowserWorkspaceDisplay(setError: (value: string) => void) {
  const [progress, setProgress] = useState<Pick<BrowserWorkspaceView, 'recordingLoginState' | 'recordingBoundary'>>({});
  const [authentication, setAuthentication] = useState<WorkspaceAuthentication>();
  const [frame, setFrame] = useState<WorkspaceFrame>();
  const [expiresAt, setExpiresAt] = useState<number>();
  const {
    desktop,
    recordingFailureLive,
    currentDesktop,
    observedDesktop,
    attachDesktop,
    disconnect,
    beginDesktop,
    completeDesktop
  } = useDesktopDisplay();
  useFrameExpiry(frame, setFrame, setError);
  return {
    view: { ...progress, authentication, frame, desktop, expiresAt, attachDesktop, recordingFailureLive },
    currentDesktop,
    observedDesktop,
    begin: (action: WorkspaceAction) => {
      beginDesktop(action);
      if (action !== 'record' && action !== 'stop') setFrame(undefined);
    },
    complete: (action: WorkspaceAction, snapshot: WorkspaceReply) => {
      const ended = action === 'release' || snapshot.authentication?.state === 'resumed';
      const capture = ['record', 'stop'].includes(action);
      setProgress(ended || snapshot.authentication ? {} : recordingProgress(snapshot));
      setAuthentication(ended ? undefined : (snapshot.authentication ?? undefined));
      completeDesktop(action, snapshot);
      if (ended) setFrame(undefined);
      else if (!capture || snapshot.authentication) setFrame(snapshot.frame ?? undefined);
      setExpiresAt(snapshot.leaseExpiresAt ?? undefined);
    },
    fail: useCallback(
      (imageRejection: string | undefined, authentication?: WorkspaceAuthentication) => {
        setProgress({});
        const keepImage = imageRejection && !authentication;
        setFrame(current => (keepImage && current ? { ...current, buttons: [], inputs: [] } : undefined));
        disconnect();
        if (keepImage) return;
        setAuthentication(current => authentication ?? (current ? { state: 'pending', fields: [] } : undefined));
        setExpiresAt(undefined);
      },
      [disconnect]
    ),
    clear: () => {
      setProgress({});
      disconnect();
      setAuthentication(undefined);
      setFrame(undefined);
      setExpiresAt(undefined);
    }
  };
}

function recordingProgress(snapshot: WorkspaceReply) {
  return {
    recordingLoginState: snapshot.recordingAuthentication?.state,
    recordingBoundary: snapshot.recordingBoundary
  };
}

function useDesktopDisplay() {
  const [desktop, setDesktop] = useState<WorkspaceDesktop>();
  const desktopRef = useRef<WorkspaceDesktop>();
  const observedDesktopRef = useRef(false);
  const [recordingFailureLive, setRecordingFailureLive] = useState(false);
  const disconnectRef = useRef<(() => void) | undefined>(undefined);
  const attachDesktop = useCallback((disconnect: () => void) => {
    disconnectRef.current?.();
    disconnectRef.current = disconnect;
    return () => {
      if (disconnectRef.current === disconnect) disconnectRef.current = undefined;
    };
  }, []);
  const disconnect = useCallback(() => {
    disconnectRef.current?.();
    disconnectRef.current = undefined;
    desktopRef.current = undefined;
    setDesktop(undefined);
    setRecordingFailureLive(false);
  }, []);
  const completeDesktop = (action: WorkspaceAction, snapshot: WorkspaceReply) => {
    if (workspaceRecordingContinues(snapshot, desktopRef.current)) setRecordingFailureLive(true);
    else if (snapshot.authentication || !sameWorkspaceDesktop(desktopRef.current, snapshot.desktop))
      setRecordingFailureLive(false);
    if (action === 'release' || snapshot.authentication) disconnect();
    else if (!['record', 'stop'].includes(action) || snapshot.desktop !== undefined) {
      desktopRef.current = snapshot.desktop ?? undefined;
      if (desktopRef.current) observedDesktopRef.current = true;
      setDesktop(desktopRef.current);
    }
  };
  return {
    desktop,
    recordingFailureLive,
    currentDesktop: useCallback(() => desktopRef.current, []),
    observedDesktop: useCallback(() => observedDesktopRef.current, []),
    attachDesktop,
    disconnect,
    completeDesktop,
    beginDesktop: (action: WorkspaceAction) => {
      if (['record', 'release', 'resume'].includes(action)) setRecordingFailureLive(false);
      if (action === 'release' || action === 'resume') disconnect();
    }
  };
}

function useFrameExpiry(
  frame: WorkspaceFrame | undefined,
  setFrame: (value: undefined) => void,
  setError: (value: string) => void
) {
  useEffect(() => {
    if (!frame) return;
    const timer = setTimeout(() => {
      setFrame(undefined);
      setError('WORKSPACE_STALE_FRAME');
    }, 14000);
    return () => clearTimeout(timer);
  }, [frame, setFrame, setError]);
}
