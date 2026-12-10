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
import { ApiMessageError } from '@/core/http/api-message';
import { browserWorkspaceCommand, workspaceRecordingFailure } from '../api/browser-workspace-api';
import type { WorkspaceAction, WorkspaceReply, CaptureOriginInput } from '../model/browser-workspace';

export function useWorkspaceSession(
  runId: string,
  clientId: string,
  command = browserWorkspaceCommand,
  releaseOnUnmount = true
) {
  const aliveRef = useRef(true);
  const ownedRef = useRef('');
  const runningRef = useRef<Promise<WorkspaceReply | undefined> | undefined>(undefined);
  const lockedRef = useRef(false);
  const revisionRef = useRef(0);
  const settle = useCallback(() => {
    revisionRef.current++;
    const scope = ownedRef.current;
    void (runningRef.current ?? Promise.resolve()).finally(() => {
      if (scope && releaseOnUnmount) void command(runId, scope, clientId, 'release').catch(() => undefined);
    });
  }, [runId, clientId, command, releaseOnUnmount]);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      settle();
    };
  }, [settle]);
  return { aliveRef, ownedRef, runningRef, lockedRef, revisionRef };
}
export type WorkspaceSession = ReturnType<typeof useWorkspaceSession>;

type WorkspaceCommandOptions = {
  runId: string;
  clientId: string;
  scope: string;
  frameId: string | undefined;
  deferTakeFrame?: boolean;
  session: WorkspaceSession;
  begin: (action: WorkspaceAction) => void;
  complete: (action: WorkspaceAction, reply: WorkspaceReply) => void;
  failure: (value: unknown, action?: WorkspaceAction) => void;
  command?: typeof browserWorkspaceCommand;
};

export function useWorkspaceCommand(options: WorkspaceCommandOptions) {
  const [activeAction, setActiveAction] = useState<WorkspaceAction>();
  const activeRef = useRef<WorkspaceAction | undefined>(undefined);
  const queuedStop = useRef<Promise<WorkspaceReply | undefined> | undefined>(undefined);
  const [stopping, setStopping] = useState(false);
  const { scope } = options;
  const { aliveRef, ownedRef, runningRef, lockedRef, revisionRef } = options.session;
  const perform = (
    action: WorkspaceAction,
    target?: string,
    value?: string,
    capture?: CaptureOriginInput
  ): Promise<WorkspaceReply | undefined> => {
    if (!scope) return Promise.resolve(undefined);
    if (queuedStop.current) return action === 'stop' ? queuedStop.current : Promise.resolve(undefined);
    // Retain the user's stop intent while a background frame is in flight.
    // Do not interrupt that request or weaken the runtime's policy/recording fences.
    if (lockedRef.current && action === 'stop' && activeRef.current === 'frame') {
      const revision = revisionRef.current;
      setStopping(true);
      const queued = (runningRef.current ?? Promise.resolve())
        .then(async () => {
          queuedStop.current = undefined;
          if (!aliveRef.current || revision !== revisionRef.current) return undefined;
          return perform('stop');
        })
        .finally(() => {
          queuedStop.current = undefined;
          if (aliveRef.current) setStopping(false);
        });
      queuedStop.current = queued;
      runningRef.current = queued;
      return queued;
    }
    if (lockedRef.current) return Promise.resolve(undefined);
    lockedRef.current = true;
    activeRef.current = action;
    setActiveAction(action);
    options.begin(action);
    if (action === 'take') {
      // A scope list requested before takeover cannot close the new lease.
      revisionRef.current++;
      ownedRef.current = scope;
    }
    const operation = executeWorkspaceCommand(options, action, target, value, capture).finally(() => {
      lockedRef.current = false;
      activeRef.current = undefined;
      if (aliveRef.current) setActiveAction(undefined);
    });
    runningRef.current = operation;
    return operation;
  };
  const busy = stopping || activeAction !== undefined;
  const inputBlocked = stopping || (busy && activeAction !== 'frame');
  return { busy, inputBlocked, perform };
}
async function executeWorkspaceCommand(
  options: WorkspaceCommandOptions,
  action: WorkspaceAction,
  target?: string,
  value?: string,
  capture?: CaptureOriginInput
) {
  const { runId, clientId, scope, frameId } = options;
  const { aliveRef, ownedRef, revisionRef } = options.session;
  const revision = revisionRef.current;
  let accepted = false;
  try {
    const snapshot = await requestFrame(
      runId,
      scope,
      clientId,
      action,
      () => {
        accepted = true;
      },
      target,
      frameId,
      value,
      options.command,
      capture,
      options.deferTakeFrame
    );
    if (acceptReply(options.session, revision, action, scope, snapshot.authentication?.state === 'resumed')) {
      if (action === 'release' || snapshot.authentication?.state === 'resumed') ownedRef.current = '';
      options.complete(action, snapshot);
      return snapshot;
    }
  } catch (error) {
    if (aliveRef.current && revision === revisionRef.current) {
      if (takeRejected(action, accepted, error)) ownedRef.current = '';
      options.failure(error, action);
      return workspaceRecordingFailure(error);
    }
  }
}

async function requestFrame(
  runId: string,
  scope: string,
  clientId: string,
  action: WorkspaceAction,
  accepted: () => void,
  target?: string,
  frameId?: string,
  value?: string,
  command = browserWorkspaceCommand,
  capture?: CaptureOriginInput,
  deferTakeFrame = false
) {
  const result = await command(
    runId,
    scope,
    clientId,
    action,
    target,
    action === 'tap' || action === 'input' ? frameId : undefined,
    value,
    ...(capture ? ([capture] as const) : [])
  ).catch(error => {
    if (
      action === 'captureOrigin' &&
      error instanceof ApiMessageError &&
      error.message === 'WORKSPACE_COMMAND_REJECTED'
    )
      return command(runId, scope, clientId, 'frame');
    throw error;
  });
  accepted();
  if (action === 'captureOrigin' && result.error === 'WORKSPACE_COMMAND_REJECTED')
    return command(runId, scope, clientId, 'frame');
  return needsSnapshot(action, result, deferTakeFrame) ? command(runId, scope, clientId, 'frame') : result;
}
function needsSnapshot(action: WorkspaceAction, result: WorkspaceReply, deferTakeFrame: boolean) {
  if (result.frame || result.desktop) return false;
  if (action === 'take') return !deferTakeFrame || Boolean(result.authentication);
  return ['tap', 'input', 'authInput', 'authSubmit'].includes(action);
}
function takeRejected(action: string, accepted: boolean, error: unknown) {
  return (
    action === 'take' &&
    !accepted &&
    error instanceof ApiMessageError &&
    error.status !== undefined &&
    error.status < 500
  );
}

function acceptReply(
  session: WorkspaceSession,
  revision: number,
  action: WorkspaceAction,
  scope: string,
  resumed: boolean
) {
  if (!session.aliveRef.current) return false;
  if (revision === session.revisionRef.current) return true;
  // A disconnected frame is discarded, but confirmed release must still end ownership.
  return (action === 'release' || (action === 'resume' && resumed)) && session.ownedRef.current === scope;
}
