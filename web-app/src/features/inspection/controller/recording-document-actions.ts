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
import { saveUniqueDestination } from './recording-review-write';
import { ApiMessageError } from '@/core/http/api-message';
import {
  closeDirectRecording,
  editRecording,
  loadRecording,
  reviseRecording,
  restartDirectRecording,
  type RecordingRestartRequest
} from '../api/recording-workspace-api';
import {
  canDiscardLocalRecordingRecovery,
  hasConfirmedRecordingCapture,
  type RecordingCaptureReview,
  type RecordingDraft,
  type RecordingRecovery
} from '../model/recording-workspace';
import type { useRecordingRecovery } from './use-recording-recovery';
import { saveRecordingAuthentication, type RecordingSessionAttempt } from './recording-session-save';
import { saveRecordingCredential } from './recording-credential-save';
import type { RecordingSessionInput, RecordingCredentialInput } from '../model/recording-authentication';
import { recordingAuthenticationReady } from '../model/recording-authentication';

type RecordingDocumentOptions = {
  draft: RecordingDraft;
  clientId: string;
  current: () => RecordingDraft;
  publish: (value: RecordingDraft) => void;
  local: ReturnType<typeof useRecordingRecovery>;
  editing: RecordingRecovery | undefined;
  setEditing: (value: RecordingRecovery | undefined) => void;
  writable: boolean;
  save: () => Promise<void>;
  owner: string;
  setWritable: (value: boolean) => void;
  captureReview: RecordingCaptureReview;
  restartAttempt: {
    get: () => RecordingRestartRequest | undefined;
    set: (value: RecordingRestartRequest | undefined) => void;
  };
  sessionAttempt?: {
    get: () => RecordingSessionAttempt | undefined;
    set: (value: RecordingSessionAttempt | undefined) => void;
  };
};
export function recordingOperations(options: RecordingDocumentOptions) {
  const { draft, clientId, current, publish, local } = options;
  return {
    claim: async (observed?: RecordingDraft) => {
      const latest = observed ?? (await loadRecording(draft.id));
      const claimed = await reviseRecording(draft.id, 'claim', latest.revision, clientId);
      publish(claimed);
      options.setWritable(true);
      if (local.current.current?.revision === latest.revision)
        local.write({ ...local.current.current, revision: claimed.revision });
    },
    ready: async () => {
      if (!options.writable || local.current.current?.outcomeUnknown || options.captureReview.unresolved(current()))
        throw new Error('RECORDING_RECOVERY_REQUIRED');
      if (options.editing) await options.save();
      await saveUniqueDestination(current(), clientId, publish);
      if (!recordingAuthenticationReady(current().content.recording))
        throw new Error('inspection.recorder.authentication.required');
      await closeBeforeReturn(current(), clientId, publish);
      const returned = await reviseRecording(draft.id, 'ready', current().revision, clientId);
      publish(returned);
      localStorage.setItem(
        'inspection-recording-return',
        JSON.stringify({ owner: options.owner, id: returned.id, returnId: returned.content.recording.returnId })
      );
    },
    reopen: async () => {
      publish(await reviseRecording(draft.id, 'reopen', current().revision, clientId));
    },
    ...authenticationOperations(options),
    recover: () => recoverRecording(options),
    discard: () => discardRecording(options),
    reviewCapture: () => {
      const value = current();
      if (!options.writable || options.editing || local.current.current || !hasConfirmedRecordingCapture(value))
        throw new Error('inspection.recorder.conflict');
      const capture = {
        revision: value.revision,
        steps: value.content.recording.captureSteps,
        scope: value.content.recording.scope,
        targetNodeId: value.content.recording.targetNodeId
      };
      local.write(capture);
      options.setEditing(capture);
    },
    restart: () => restartRecording(options)
  };
}

async function restartRecording(options: RecordingDocumentOptions) {
  const current = options.current();
  admitRestart(options, current);
  const attempt = options.restartAttempt.get() ?? {
    requestId: crypto.randomUUID(),
    clientId: options.clientId,
    expectedRevision: current.revision
  };
  options.restartAttempt.set(attempt);
  let reopened: RecordingDraft;
  try {
    reopened = await restartDirectRecording(current.id, attempt);
  } catch (failure) {
    if (failure instanceof ApiMessageError && failure.status && failure.status < 500) {
      options.restartAttempt.set(undefined);
      if (!/^[A-Z][A-Z_0-9]{0,79}$/.test(failure.message)) throw new Error('inspection.recorder.saveFailed');
      throw failure;
    }
    throw new Error('inspection.recorder.restartUncertain');
  }
  options.restartAttempt.set(undefined);
  if (reopened.revision < options.current().revision) return;
  options.publish(reopened);
  if (reopened.content.recording.direct?.state !== 'started')
    throw new Error(reopened.content.recording.errorCode ?? 'DIRECT_RECORDING_START_FAILED');
}
function admitRestart(options: RecordingDocumentOptions, draft: RecordingDraft) {
  if (
    !options.writable ||
    options.editing ||
    options.local.current.current ||
    !draft.content.recording.direct ||
    ['returned', 'imported'].includes(draft.content.recording.phase)
  )
    throw new Error('inspection.recorder.conflict');
}

async function discardRecording(options: RecordingDocumentOptions) {
  const { current, publish, clientId, local } = options;
  const retained = local.current.current;
  if (retained && canDiscardLocalRecordingRecovery(current().content.recording)) {
    local.discard();
    options.setEditing(undefined);
    return;
  }
  if (!options.writable) throw new Error('inspection.recorder.conflict');
  const uncertain = retained?.outcomeUnknown;
  if (uncertain) publish(await reviseRecording(options.draft.id, 'interrupt', current().revision, clientId));
  if (uncertain || current().content.recording.phase === 'interrupted') {
    const saved = current();
    publish(
      await editRecording(saved.id, clientId, {
        revision: saved.revision,
        steps: saved.content.recording.steps,
        scope: saved.content.recording.scope,
        targetNodeId: saved.content.recording.targetNodeId
      })
    );
  }
  local.discard();
  options.captureReview.acknowledge(current());
  options.setEditing(undefined);
}

async function recoverRecording(options: RecordingDocumentOptions) {
  const value = options.local.current.current;
  const current = options.current();
  const phase = current.content.recording.phase;
  if (!options.writable || !value || ['returned', 'imported'].includes(phase))
    throw new Error('inspection.recorder.conflict');
  if (value.outcomeUnknown)
    options.publish(await reviseRecording(current.id, 'interrupt', current.revision, options.clientId));
  else if (phase === 'recording') throw new Error('inspection.recorder.conflict');
  const restored = {
    revision: options.current().revision,
    steps: value.steps,
    scope: value.scope,
    targetNodeId: value.targetNodeId
  };
  options.local.adopt();
  options.local.write(restored);
  options.setEditing(restored);
}

async function closeBeforeReturn(draft: RecordingDraft, clientId: string, publish: (value: RecordingDraft) => void) {
  if (draft.content.recording.direct && draft.content.recording.direct.state !== 'closed')
    publish(await closeDirectRecording(draft.id, clientId, draft.revision));
}

function authenticationOperations(options: RecordingDocumentOptions) {
  const blocked = () =>
    Boolean(options.editing || options.local.current.current || options.captureReview.unresolved(options.current()));
  return {
    saveCredential: (input: RecordingCredentialInput, live = false) =>
      saveRecordingCredential({ ...options, blocked }, input, live),
    saveSession: (input: RecordingSessionInput) =>
      saveRecordingAuthentication(
        {
          ...options,
          blocked,
          sessionAttempt: options.sessionAttempt ?? { get: () => undefined, set: () => {} }
        },
        input
      )
  };
}
