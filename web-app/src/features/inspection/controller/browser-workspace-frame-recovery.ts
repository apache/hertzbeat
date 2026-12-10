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
import { sameWorkspaceDesktop, workspaceCommandError, workspaceTransientFailure } from '../api/browser-workspace-api';
import { ApiMessageError } from '@/core/http/api-message';
import type { WorkspaceAction, WorkspaceDesktop, WorkspaceReply } from '../model/browser-workspace';
import type { RecordingPageFrame, RecordingPageState } from '../model/recording-page-protocol';

export type PageStamp = Pick<RecordingPageFrame, 'leaseId' | 'sequence'> & { connection: symbol; live: boolean };
export type FrameBusy = { revision: number; desktop: WorkspaceDesktop } | { revision: number; page: PageStamp };
export type FrameBusyRef = { current: FrameBusy | false | undefined };

// A queued semantic read may finish after a view loses its pixels. Keep only its receipt identity.
export function observeCheckpoint(state: RecordingPageState, connection: symbol, previous: PageStamp | undefined) {
  if (state.status === 'live') {
    const { leaseId, sequence } = state.frame;
    return { connection, leaseId, sequence, live: true };
  }
  if (state.status === 'error' && state.error === 'WORKSPACE_FRAME_UNAVAILABLE' && previous?.connection === connection)
    return { ...previous, live: false };
}

export function samePageLease(first: PageStamp, next: PageStamp | undefined) {
  return next?.connection === first.connection && next.leaseId === first.leaseId;
}

// Only a correlated command receipt can identify the live view at the checkpoint.
const checkpointPage = Symbol('recording checkpoint page');
type PageCheckpoint = WorkspaceReply & { [checkpointPage]?: PageStamp };

export function bindPageCheckpoint(reply: WorkspaceReply, page: PageStamp): PageCheckpoint {
  if (reply.desktop || reply.authentication || reply.recordingAuthentication || !Array.isArray(reply.steps))
    return reply;
  const renewed = (reply.leaseExpiresAt ?? 0) > Date.now();
  const confirmed = page.live && !!reply.frame && !reply.error && !reply.recordingError && renewed;
  return confirmed || deferredCheckpoint(reply, renewed) ? { ...reply, [checkpointPage]: page } : reply;
}

function deferredCheckpoint(reply: WorkspaceReply, renewed: boolean) {
  if (reply.frame !== null || reply.steps?.length !== 0) return false;
  if (reply.error) return reply.error === 'WORKSPACE_BUSY' && !reply.recordingError && reply.leaseExpiresAt === null;
  return reply.recordingError === 'WORKSPACE_BUSY' && renewed;
}

// A successful poll confirms only that poll's recovery, never a rejected user command.
export function frameBusyRecovered(
  previous: FrameBusy | false | undefined,
  action: WorkspaceAction,
  snapshot: PageCheckpoint,
  current: { revision: number; owned: boolean; desktop: WorkspaceDesktop | undefined }
) {
  if (
    action !== 'frame' ||
    !previous ||
    previous.revision !== current.revision ||
    !current.owned ||
    snapshot.authentication ||
    snapshot.error ||
    snapshot.recordingError
  )
    return false;
  if ('page' in previous) return !current.desktop && samePageLease(previous.page, snapshot[checkpointPage]);
  return (
    sameWorkspaceDesktop(previous.desktop, current.desktop) && sameWorkspaceDesktop(previous.desktop, snapshot.desktop)
  );
}

export function nextFrameBusy(
  previous: FrameBusy | false | undefined,
  action: WorkspaceAction | undefined,
  failure: unknown,
  desktop: WorkspaceDesktop | undefined,
  revision: number
): FrameBusy | false | undefined {
  // Keep explicit-command failures sticky even if another background poll also fails.
  if (previous === false || (action && action !== 'frame')) return false;
  if (action !== 'frame' || !workspaceTransientFailure(failure) || workspaceCommandError(failure) !== 'WORKSPACE_BUSY')
    return undefined;
  if (desktop) return { revision, desktop };
  const page = failedCheckpointPage(failure);
  return page ? { revision, page } : undefined;
}

export function failedCheckpointPage(failure: unknown) {
  const receipt = failure instanceof ApiMessageError ? failure.data : undefined;
  if (receipt && typeof receipt === 'object' && checkpointPage in receipt)
    return (receipt as PageCheckpoint)[checkpointPage];
}
