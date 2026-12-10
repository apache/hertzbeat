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
import { reviewFields, storeAssertion } from './recording-review-write';
import type { RecordedStep } from '../model/browser-actions';
import { fillRecordingCredential } from '../api/recording-page-api';
import type { RecordingCredentialInput } from '../model/recording-authentication';
import { errorKey, recordingStartErrors } from '../model/browser-workspace-status';
import type {
  RecordingDraft,
  RecordingRecovery,
  RecordingWorkspaceView,
  RecordingCaptureReview
} from '../model/recording-workspace';
import { canRestartRecording, hasConfirmedRecordingCapture } from '../model/recording-workspace';
import { editRecording, closeDirectRecording, parseRecordingSteps } from '../api/recording-workspace-api';
import { cancelWorkflowRun } from '../api/workflow-api';
import type { useRecordingBrowser } from './use-recording-browser';
import type { useRecordingRecovery } from './use-recording-recovery';
import type { recordingOperations } from './recording-document-actions';

export function recordingFailure(failure: unknown) {
  if (!(failure instanceof Error)) return 'inspection.recorder.saveFailed';
  const { message } = failure;
  if (message.startsWith('inspection.')) return message;
  const fill = /^RECORDING_FILL_(FORM_UNAVAILABLE|NOT_EMPTY|UNAVAILABLE|UNCONFIRMED|STALE)$/.exec(message);
  if (fill) return 'inspection.recorder.fill.' + fill[1];
  if (Object.hasOwn(recordingLifecycleErrors, message)) return recordingLifecycleErrors[message]!;
  if (/^(?:CREDENTIAL_|INVALID_CREDENTIAL)/.test(message)) return `credentials.errors.${message}`;
  if (message === 'INVALID_RECORDING_CREDENTIAL') return 'inspection.recorder.authentication.invalidCredential';
  if (['WORKSPACE_OWNER_REQUIRED', 'WORKSPACE_OWNER_CONFLICT', 'INSPECTION_ADMIN_REQUIRED'].includes(message))
    return errorKey(message);
  return message.includes('CONFLICT') ? 'inspection.recorder.conflict' : 'inspection.recorder.saveFailed';
}
const recordingLifecycleErrors: Record<string, string> = {
  ...recordingStartErrors,
  WORKSPACE_VIEWER_CONNECTED: 'inspection.recorder.viewerConnected',
  DIRECT_RECORDING_ACTIVE: 'inspection.recorder.browserActive',
  DIRECT_RECORDING_START_FAILED: 'inspection.recorder.browserStartFailed',
  WORKSPACE_REMOTE_UNAVAILABLE: 'inspection.browser.unavailable',
  WORKSPACE_UNAVAILABLE: 'inspection.browser.unavailable',
  RECORDING_AUTHENTICATION_REQUIRED: 'inspection.recorder.authentication.required',
  AUTH_SUCCESS_NOT_CONFIRMED: 'inspection.recorder.authentication.notConfirmed',
  RECORDING_SESSION_CAPTURE_FAILED: 'inspection.recorder.authentication.notConfirmed',
  INVALID_RECORDING_SESSION: 'inspection.recorder.authentication.notConfirmed',
  SESSION_SNAPSHOT_REJECTED: 'inspection.recorder.authentication.notConfirmed',
  RECORDING_SESSION_UNAVAILABLE: 'inspection.recorder.authentication.unavailable',
  RECORDING_AUTHENTICATION_RESTART_REQUIRED: 'inspection.recorder.authentication.restartRequired',
  CREDENTIAL_ENCRYPTION_UNAVAILABLE: 'inspection.recorder.authentication.encryptionRequired',
  BROWSER_DOMAIN_EGRESS_UNVERIFIED: 'inspection.recorder.authentication.unverified'
};

type WorkspaceContext = {
  draft: RecordingDraft;
  writable: boolean;
  mayWrite: () => boolean;
  busy: boolean;
  browser: ReturnType<typeof useRecordingBrowser>;
  editing: RecordingRecovery | undefined;
  local: ReturnType<typeof useRecordingRecovery>;
  error: string;
  current: () => RecordingDraft;
  clientId: string;
  publish: (draft: RecordingDraft) => void;
  active: { current: boolean };
  setEditing: (value: RecordingRecovery | undefined) => void;
  setError: (value: string) => void;
  run: (operation: () => Promise<void>, errorOwner?: 'workspace' | 'caller') => Promise<void>;
  claim: () => Promise<void>;
  operations: ReturnType<typeof recordingOperations>;
  save: () => Promise<void>;
  captureReview: RecordingCaptureReview;
};

export function workspaceView(context: WorkspaceContext): RecordingWorkspaceView {
  const { draft, writable, busy, browser, editing, local, error, run, operations, save } = context;
  return {
    draft,
    writable,
    domainApprovalClientId: context.clientId,
    busy: busy || browser.busy,
    dirty: Boolean(editing),
    recovery: Boolean(local.value && !editing && !browser.busy) || Boolean(local.error),
    recoveryUncertain: Boolean(local.value?.outcomeUnknown),
    canRestart: canRestartRecording(draft, error || browser.error, writable, Boolean(editing || local.value)),
    restart: () => run(operations.restart),
    confirmedCapture: !editing && !local.value && hasConfirmedRecordingCapture(draft),
    captureNeedsReview: context.captureReview.unresolved(draft),
    reviewCapture: () => run(() => Promise.resolve(operations.reviewCapture())),
    ...reviewFields(context),
    error: error || local.error,
    browser: workspaceBrowser(context),
    change: (steps, target) => changeRecordingSteps(context, steps, target),
    claim: context.claim,
    save: () => run(save),
    setReplayProfile: profile =>
      run(async () => {
        if (!context.writable || context.editing || context.local.current.current)
          throw new Error('RECORDING_RECOVERY_REQUIRED');
        const current = context.current();
        context.publish(
          await editRecording(current.id, context.clientId, {
            revision: current.revision,
            steps: current.content.recording.steps,
            targetNodeId: current.content.recording.targetNodeId,
            scope: current.content.recording.scope,
            replayProfile: profile
          })
        );
      }),
    saveAssertion: (target, assertion) => storeAssertion(context, target, assertion),
    ready: () => run(operations.ready),
    reopen: () => run(operations.reopen),
    ...credentialActions(context),
    saveSession: input => run(() => operations.saveSession(input)),
    recover: () => {
      void run(() => Promise.resolve(operations.recover()));
    },
    discardRecovery: () => {
      void run(operations.discard);
    },
    cancel: () =>
      run(async () => {
        if (draft.content.recording.direct)
          context.publish(await closeDirectRecording(draft.id, context.clientId, context.current().revision));
        else await cancelWorkflowRun(draft.content.recording.runId);
        browser.select(browser.scope);
      })
  };
}

function credentialActions(context: WorkspaceContext) {
  const { browser, run, operations, current, clientId, draft } = context;
  if (!browser.credential)
    return {
      saveCredential: (input: RecordingCredentialInput) => run(() => operations.saveCredential(input), 'caller')
    };
  const admitted = browser.credential;
  const write = (input?: RecordingCredentialInput) =>
    admitted(frame => {
      if (context.active.current) throw new Error('inspection.browser.auth.busy');
      return run(async () => {
        const latest = current();
        const recording = latest.content.recording;
        if (recording.phase !== 'recording' || recording.runId !== draft.content.recording.runId)
          throw new Error('RECORDING_FILL_STALE');
        if (input) return operations.saveCredential(input, true);
        const selected = draft.content.recording.authentication?.credentialRef;
        const auth = recording.authentication;
        if (!selected || auth?.credentialRef !== selected || auth.state !== 'configured')
          throw new Error('RECORDING_FILL_UNAVAILABLE');
        await fillRecordingCredential(latest.id, clientId, latest.revision, frame);
      }, 'caller');
    });
  return { saveCredential: (input: RecordingCredentialInput) => write(input), fillCredential: () => write() };
}

function changeRecordingSteps(context: WorkspaceContext, steps: RecordedStep[], targetNodeId: string) {
  const { writable, active, current, local, browser, setEditing, setError } = context;
  try {
    if (
      !writable ||
      active.current ||
      local.current.current?.outcomeUnknown ||
      (local.current.current && !context.editing) ||
      ['recording', 'returned', 'imported'].includes(current().content.recording.phase)
    )
      return;
    const value = {
      revision: current().revision,
      steps: parseRecordingSteps(steps),
      targetNodeId,
      scope: browser.scope
    };
    local.write(value);
    setEditing(value);
    setError('');
  } catch (failure) {
    setError(recordingFailure(failure));
  }
}

function workspaceBrowser(context: WorkspaceContext) {
  const { browser, busy, writable, editing, local, draft, captureReview, current, setError } = context;
  const frozen = busy || !writable || Boolean(editing) || Boolean(local.value);
  return {
    ...browser,
    perform: (...args: Parameters<typeof browser.perform>) => {
      const [action] = args;
      if (action === 'record' && captureReview.unresolved(current())) {
        setError('inspection.recorder.reviewCaptureFirst');
        return Promise.resolve(undefined);
      }
      if (action === 'record') captureReview.reset();
      return browser.perform(...args);
    },
    held: browser.held && writable,
    requestPending: browser.busy || busy,
    scopeLocked: Boolean(draft.content.recording.scope),
    busy: browser.busy || frozen,
    inputBlocked: browser.inputBlocked || recordingInputFrozen(context)
  };
}
function recordingInputFrozen({ browser, busy, writable, editing, local }: WorkspaceContext) {
  if (busy || !writable) return true;
  const liveReview = browser.recordingFailureLive && !local.value?.outcomeUnknown;
  return !liveReview && Boolean(editing || local.value);
}
