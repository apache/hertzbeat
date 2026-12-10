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
import type { BrowserWorkspaceView } from './browser-workspace';
import {
  closedRecordingAuthentication,
  type RecordingContent,
  type RecordingWorkspaceView
} from './recording-workspace';

const interactiveBrowsersBusyKey = 'inspection.recorder.interactiveBrowsersBusy';

const sharedRecordingErrors = {
  PAGE_LOAD_FAILED: 'inspection.execution.error.PAGE_LOAD_FAILED',
  BROWSER_TARGET_AUTHORIZATION_REQUIRED: 'browserDomain.evidence.APPROVABLE',
  BROWSER_TARGET_HARD_DENY: 'browserDomain.evidence.HARD_DENY',
  BROWSER_TARGET_POLICY_CONFLICT: 'browserDomain.errors.conflict',
  BROWSER_TARGET_REALM_CHANGED: 'inspection.authorization.realmChanged',
  BROWSER_TARGET_WEBSOCKET_UNSUPPORTED: 'inspection.execution.error.BROWSER_TARGET_WEBSOCKET_UNSUPPORTED'
};

export const recordingStartErrors: Readonly<Record<string, string>> = {
  ...sharedRecordingErrors,
  BROWSER_DOMAIN_START_FAILED: 'inspection.recorder.direct.startFailed',
  BROWSER_TARGET_DNS_UNRESOLVED: 'inspection.authorization.unresolved',
  BROWSER_TARGET_LIMIT: 'inspection.execution.error.BROWSER_TARGET_LIMIT',
  BROWSER_SCOPE_BUSY: interactiveBrowsersBusyKey,
  DIRECT_RECORDING_CLEANUP_PENDING: 'inspection.recorder.browserClosing'
};

export function interruptedRecordingErrorKey({ direct, errorCode }: RecordingContent) {
  if (direct?.state !== 'interrupted' || !errorCode || !Object.hasOwn(recordingStartErrors, errorCode))
    return undefined;
  return recordingStartErrors[errorCode];
}

export function recordingEmptyKey(state: RecordingWorkspaceView) {
  if (closedRecordingAuthentication(state.draft)) return 'inspection.recorder.authentication.restartRequired';
  const { browser, draft } = state;
  const recording = draft.content.recording;
  const interruption = interruptedRecordingErrorKey(recording);
  if (interruption) return interruption;
  if (state.canRestart) return 'inspection.recorder.browserClosed';
  if (!browser.scopes.length)
    return recording.direct ? 'inspection.recorder.direct.noBrowser' : 'inspection.browser.empty';
  if (canClaimLiveRecording(state)) return 'inspection.recorder.claimRecordingHint';
  if (state.writable && !browser.held && !browser.busy && !browser.scopeLocked)
    return 'inspection.recorder.browserStartHint';
  return 'inspection.browser.noFrame';
}

function canClaimLiveRecording(state: RecordingWorkspaceView) {
  const recording = state.draft.content.recording;
  return (
    !state.writable &&
    !state.busy &&
    !state.recovery &&
    recording.phase === 'recording' &&
    recording.direct?.state === 'started' &&
    state.browser.scopes.includes(recording.scope)
  );
}

const workspaceErrors: Record<string, string> = {
  ...sharedRecordingErrors,
  BROWSER_TARGET_RECORDING_RESTART_PROVENANCE_REQUIRED:
    'inspection.execution.error.BROWSER_TARGET_RECORDING_RESTART_PROVENANCE_REQUIRED',
  BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED:
    'inspection.execution.error.BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED',
  BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE:
    'inspection.execution.error.BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE',
  BROWSER_TARGET_RECORDING_REALM_AMBIGUOUS: 'inspection.execution.error.BROWSER_TARGET_RECORDING_REALM_AMBIGUOUS',

  RECORDING_LEGACY_DRAFT_CONFLICT: 'inspection.recorder.legacyDraftConflict',
  BROWSER_REPLAY_UNSUPPORTED: 'inspection.recorder.draftOnly',
  BROWSER_TARGET_DNS_UNRESOLVED: 'browserDomain.evidence.UNRESOLVED',
  BROWSER_TARGET_REVIEW_STALE: 'browserDomain.errors.conflict',
  BROWSER_TARGET_LIMIT: 'browserDomain.errors.unavailable',
  RECORDING_DOCUMENT_CONFLICT: 'inspection.recorder.conflict',
  RECORDING_RECOVERY_REQUIRED: 'inspection.recorder.recovery',
  AUTH_FORM_UNSUPPORTED: 'inspection.browser.auth.unsupported',
  AUTH_STALE_CONTROL: 'inspection.browser.auth.unsupported',
  AUTH_SUCCESS_NOT_CONFIRMED: 'inspection.browser.auth.unconfirmed',
  WORKSPACE_BUSY: 'inspection.browser.auth.busy',
  WORKSPACE_SENSITIVE: 'inspection.browser.sensitive',
  WORKSPACE_STALE_FRAME: 'inspection.browser.stale',
  WORKSPACE_OWNER_CONFLICT: 'inspection.browser.denied',
  INSPECTION_ADMIN_REQUIRED: 'inspection.browser.denied',
  WORKSPACE_OWNER_REQUIRED: 'inspection.browser.denied',
  WORKSPACE_CLOSED: 'inspection.browser.closed',
  WORKSPACE_NOT_FOUND: 'inspection.browser.closed',
  WORKSPACE_LIMIT: 'inspection.browser.closed',
  WORKSPACE_ACTION_UNCONFIRMED: 'inspection.browser.uncertain',
  WORKSPACE_RECORDING_LIMIT: 'inspection.browser.recording.limit',
  WORKSPACE_RECORDING_UNSUPPORTED: 'inspection.browser.recording.unsupported',
  WORKSPACE_RECORDING_LOGIN_REQUIRED: 'inspection.browser.recording.loginRequired',
  WORKSPACE_RECORDING_INCOMPLETE: 'inspection.browser.recording.incomplete',
  WORKSPACE_REMOTE_UNAVAILABLE: 'inspection.recorder.browserStartFailed',
  DIRECT_RECORDING_EXPIRED: 'inspection.recorder.sessionExpired',
  WORKSPACE_UNAVAILABLE: 'inspection.browser.unavailable'
};
const directWorkspaceErrors: Record<string, string> = {
  ...workspaceErrors,
  BROWSER_SCOPE_BUSY: interactiveBrowsersBusyKey
};
export function errorKey(
  error: string,
  capabilities?: Pick<BrowserWorkspaceView, 'frame' | 'authentication'>,
  direct = false
) {
  if (direct && ['WORKSPACE_CLOSED', 'WORKSPACE_NOT_FOUND'].includes(error)) return 'inspection.recorder.browserClosed';
  if (error === 'WORKSPACE_SENSITIVE') {
    if (capabilities?.authentication)
      return capabilities.frame ? 'inspection.browser.sensitive' : 'inspection.browser.auth.sensitive';
    return capabilities?.frame ? 'inspection.browser.sensitiveReadOnly' : 'inspection.browser.sensitiveUnavailable';
  }
  return (direct ? directWorkspaceErrors : workspaceErrors)[error] ?? 'inspection.browser.disconnected';
}
export function statusKey(state: BrowserWorkspaceView) {
  if (state.requestPending ?? state.busy) return 'inspection.browser.waiting';
  if (!state.held) return 'inspection.browser.notControlled';
  return state.authentication ? 'inspection.browser.auth.controlled' : 'inspection.browser.controlled';
}
export function leaseKey(state: BrowserWorkspaceView) {
  return state.authentication ? 'inspection.browser.auth.lease' : 'inspection.browser.lease';
}
