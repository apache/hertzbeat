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
import { recordingCanvasOrigin } from './recording-replay-support';
import type { EditorContent } from './editor-checkpoint';
import { ordinaryInputTarget, type RecordedStep } from './browser-actions';
import type { BrowserWorkspaceView } from './browser-workspace';
import type { ReviewAssertion } from './browser-assertion';
import type { RecordingPageView } from './recording-page-protocol';
import type {
  RecordingAuthentication,
  RecordingSessionInput,
  RecordingCredentialInput
} from './recording-authentication';
import { buildInspectionWorkflowEditPath, inspectionRoutePaths } from '@/shared/navigation/app-paths';

export type RecordingContent = {
  sourceCheckpointId: string;
  sourceRevision: number;
  runId: string;
  scope: string;
  phase: 'idle' | 'recording' | 'review' | 'interrupted' | 'returned' | 'imported';
  steps: RecordedStep[];
  captureSteps: RecordedStep[];
  sourceReplayProfile?: 'authorized-site-v1' | 'strict' | undefined;
  originAware?: boolean | undefined;
  targetNodeId: string;
  reviewAssertion?: ReviewAssertion | undefined;
  returnId?: string | undefined;
  importedCheckpointId?: string | undefined;
  errorCode?: string | undefined;
  lastCommandId?: string | undefined;
  authentication?: RecordingAuthentication | undefined;
  direct?:
    | {
        initialClaim?: boolean | undefined;
        targetUrl: string;
        collectorIdentity: string;
        state: 'new' | 'starting' | 'started' | 'interrupted' | 'closed';
        restarts?: unknown;
        expiresAt?: number | undefined;
      }
    | undefined;
};
export type RecordingDraft = {
  id: string;
  revision: number;
  workflowId: string | null;
  baseDraftVersion: number;
  updatedAt: number;
  content: EditorContent & { recording: RecordingContent };
};
export type RecordingCreator = Pick<RecordingDraft, 'id' | 'revision'> & { owner: string; clientId: string };
export type RecordingCreatorHandoff = { writer: RecordingCreator; consumed: () => void };
export type RecordingRecovery = {
  replayProfile?: 'authorized-site-v1' | 'strict' | undefined;
  revision: number;
  steps: RecordedStep[];
  targetNodeId: string;
  scope: string;
  outcomeUnknown?: boolean | undefined;
  pendingStep?: RecordedStep | undefined;
};
export type RecordingCaptureReview = {
  unresolved: (draft: RecordingDraft) => boolean;
  acknowledge: (draft: RecordingDraft) => void;
  reset: () => void;
};
export type RecordingWorkspaceView = {
  onAssertionDirty?: ((dirty: boolean) => void) | undefined;
  backToEditor?: () => void;
  draft: RecordingDraft;
  browser: BrowserWorkspaceView & { page?: RecordingPageView | undefined };
  domainApprovalClientId?: string;
  steps: RecordedStep[];
  target: string;
  writable: boolean;
  busy: boolean;
  dirty: boolean;
  recovery: boolean;
  recoveryUncertain?: boolean;
  canRestart?: boolean;
  restart?: () => Promise<void>;
  confirmedCapture?: boolean;
  captureNeedsReview?: boolean;
  reviewCapture?: () => Promise<void>;
  error: string;
  change: (steps: RecordedStep[], target: string) => void;
  claim: () => Promise<void>;
  save: () => Promise<void>;
  setReplayProfile?: ((profile: 'authorized-site-v1' | 'strict') => Promise<void>) | undefined;
  saveAssertion: (targetNodeId: string, assertion: ReviewAssertion) => Promise<boolean>;
  ready: () => Promise<void>;
  reopen: () => Promise<void>;
  recover: () => void;
  discardRecovery: () => void;
  cancel: () => Promise<void>;
  fillCredential?: () => Promise<void>;
  saveCredential?: ((input: RecordingCredentialInput) => Promise<void>) | undefined;
  saveSession?: ((input: RecordingSessionInput) => Promise<void>) | undefined;
};
export function recordedLoginComplete(state: RecordingWorkspaceView) {
  return (
    state.browser.recordingLoginState === 'complete' ||
    state.draft.content.recording.authentication?.state === 'complete'
  );
}

export function hasRecordingImport(recording: RecordingContent, canvas: EditorContent['canvas']) {
  if (recording.phase !== 'imported' || !recording.importedCheckpointId || !recording.returnId) return false;
  const group = 'recording-' + recording.returnId;
  return canvas.nodes.some(
    node =>
      (node.type === 'stepGroup' && node.id === group) ||
      (node.type === 'signIn' && node.id === group + '-authentication')
  );
}

export function recordingReturnPath(draft: RecordingDraft) {
  const base = draft.workflowId ? buildInspectionWorkflowEditPath(draft.workflowId) : inspectionRoutePaths.create;
  const search = new URLSearchParams({
    checkpoint: draft.content.recording.importedCheckpointId ?? draft.content.recording.sourceCheckpointId,
    recording: draft.id
  });
  const recording = draft.content.recording;
  if (recording.phase === 'imported' && recording.importedCheckpointId && recording.targetNodeId)
    search.set('check', recording.targetNodeId);
  return `${base}?${search}`;
}
export const recordingCurrentFlowPath = (draft: RecordingDraft) =>
  draft.workflowId ? buildInspectionWorkflowEditPath(draft.workflowId) : undefined;
export function recordingTargetOrigin(draft: RecordingDraft) {
  return recordingCanvasOrigin(draft.content.canvas) ?? '';
}
export const recordingRecoveryKey = (owner: string, id: string) => `inspection-recording:${owner}:${id}`;
export const recordingSourceKey = (owner: string, workflowId = '') =>
  `inspection-recording-source:${owner}:${workflowId}`;
export function canDiscardLocalRecordingRecovery({ phase, direct }: RecordingContent) {
  return (
    phase === 'returned' ||
    phase === 'imported' ||
    (direct?.state === 'closed' && (phase === 'review' || phase === 'idle'))
  );
}
export function interruptedRecordingRecovery(draft: RecordingDraft): RecordingRecovery | undefined {
  const recording = draft.content.recording;
  if (recording.phase !== 'interrupted' || !recording.captureSteps.length) return undefined;
  return {
    revision: draft.revision,
    steps: recording.captureSteps,
    scope: recording.scope,
    targetNodeId: recording.targetNodeId,
    outcomeUnknown: true
  };
}
export function hasConfirmedRecordingCapture(draft: RecordingDraft) {
  const recording = draft.content.recording;
  return (
    ['idle', 'review'].includes(recording.phase) &&
    recording.captureSteps.length > 0 &&
    JSON.stringify(recording.captureSteps) !== JSON.stringify(recording.steps)
  );
}
export function canRestartRecording(draft: RecordingDraft, error: string, writable: boolean, blocked: boolean) {
  const recording = draft.content.recording;
  if (
    recording.authentication ||
    !writable ||
    blocked ||
    !recording.direct ||
    ['returned', 'imported'].includes(recording.phase)
  )
    return false;
  if (
    [
      'WORKSPACE_VIEWER_CONNECTED',
      'WORKSPACE_OWNER_CONFLICT',
      'DIRECT_RECORDING_ACTIVE',
      'inspection.recorder.viewerConnected',
      'inspection.recorder.browserActive',
      'inspection.browser.denied'
    ].includes(error)
  )
    return false;
  return (
    ['closed', 'interrupted'].includes(recording.direct.state) ||
    [
      'WORKSPACE_CLOSED',
      'WORKSPACE_NOT_FOUND',
      'WORKSPACE_REMOTE_UNAVAILABLE',
      'WORKSPACE_UNAVAILABLE',
      'DIRECT_RECORDING_EXPIRED'
    ].includes(error)
  );
}
export function reviseRecordedTarget(step: RecordedStep, target: string): RecordedStep {
  return {
    ...step,
    target,
    ...((step.type === 'input' || step.type === 'select') && !ordinaryInputTarget(target) ? { value: '' } : {}),
    ...('locator' in step && step.locator ? { locator: { ...step.locator, name: target } } : {})
  };
}

export function closedRecordingAuthentication(draft: RecordingDraft) {
  const recording = draft.content.recording;
  return (
    recording.direct?.state === 'closed' &&
    Boolean(recording.authentication) &&
    !recording.authentication?.sessionId &&
    !recording.authentication?.credentialRef
  );
}
