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
import { useRef, useState, useLayoutEffect, type MutableRefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import type { WorkflowDraft } from '../model/workflow-contract';
import { inspectionQueryKeys } from '../model/inspection-query-keys';
import { workflowDraftSignature } from '../model/workflow-draft-signature';
import { mergeWorkflow } from '../flowgram/workflow';
import { writeWorkflow, type WriteMode, type EditorWriteResult } from './workflow-editor-write';
import type { EditorViewport } from '../model/editor-checkpoint';
import type { useDraftTrialRecovery } from './use-draft-trial-recovery';
import { scheduleAuthorizationError } from '../model/workflow-schedule-authorization';
import { useWorkflowScheduleAuthorization } from './use-workflow-schedule-authorization';
import type { WorkflowAuthorizationGate } from '../model/workflow-authorization';
import { useWorkflowAuthorization } from './use-workflow-authorization';
import { workflowAuthorizationErrorKey } from '../model/workflow-authorization';

type EditorWriteState = {
  name: string;
  draft: WorkflowDraft | undefined;
  setDraft: (draft: WorkflowDraft) => void;
  workflow: WorkflowJSON;
  setWorkflow: (canvas: WorkflowJSON) => void;
  snapshotRef: MutableRefObject<(() => WorkflowJSON) | undefined>;
  getViewport: () => EditorViewport | undefined;
};

export function useWorkflowWriteState(
  state: EditorWriteState,
  recovery: ReturnType<typeof useDraftTrialRecovery>,
  savedSignature: MutableRefObject<string>,
  trialOwner: string | undefined,
  reveal: (written: EditorWriteResult) => Promise<void>,
  sourceRecordingId: () => string | undefined
) {
  const feedback = useWriteFeedback();
  const { saving, busy, notice, error, setNotice, setError } = feedback;
  const acknowledge = useWorkflowAcknowledgement(state, savedSignature, setNotice);
  const authorization = useWorkflowAuthorization(sourceRecordingId);
  const scheduleAuthorization = useWorkflowScheduleAuthorization();
  const latest = useLatestEditorState(state);
  const save = async (mode: WriteMode) => {
    if (saving.current || !authorization.isCurrent()) return;
    if (recovery.unresolved() && mode !== 'trial') {
      setError('inspection.workflow.trialUncertain');
      return;
    }
    feedback.begin();
    try {
      const canvas = captureEditorCanvas(state);
      const guarded = currentWriteAuthorization(mode, authorization, latest, state.name, canvas);
      const written = await writeWorkflow(
        mode,
        state.name,
        canvas,
        state.draft,
        saved => {
          if (authorization.isCurrent()) acknowledge(saved, canvas);
        },
        trialOwner,
        state.getViewport(),
        guardedTrialRecovery(recovery, authorization.isCurrent),
        guarded,
        input => scheduleAuthorization.confirm(input, guarded.isCurrent)
      );
      if (!authorization.isCurrent()) return;
      setNotice(written.notice);
      if (mode === 'trial') recovery.clear();
      await reveal(withAuthorizationSource(written, sourceRecordingId()));
    } catch (failure) {
      if (authorization.isCurrent()) setError(recovery.pending.current ? undefined : editorError(failure));
    } finally {
      feedback.finish();
    }
  };
  return {
    busy,
    notice,
    error,
    setError,
    save,
    pending: () => saving.current,
    authorization: authorization.view,
    scheduleAuthorization: scheduleAuthorization.view
  };
}

function guardedTrialRecovery(recovery: ReturnType<typeof useDraftTrialRecovery>, isCurrent: () => boolean) {
  return {
    pending: recovery.pending.current,
    prepared: (value: Parameters<typeof recovery.prepared>[0]) => {
      if (isCurrent()) recovery.prepared(value);
    },
    clear: () => {
      if (isCurrent()) recovery.clear();
    },
    createCheckpoint: recovery.createCheckpoint,
    unresolved: recovery.unresolved
  };
}

function withAuthorizationSource(written: EditorWriteResult, sourceRecordingId: string | undefined) {
  return written.saved && sourceRecordingId ? { ...written, sourceRecordingId } : written;
}

function editorError(failure: unknown) {
  if (
    failure instanceof Error &&
    /^CHATGPT_SCHEDULE_|^CHATGPT_REAUTH_REQUIRED$|^SCHEDULE_VERSION_CONFLICT$/.test(failure.message)
  )
    return scheduleAuthorizationError(failure.message);
  if (failure instanceof Error && failure.message === 'BROWSER_TARGET_START_CANCELLED')
    return 'inspection.authorization.startCancelled';
  if (failure instanceof Error && failure.message.startsWith('BROWSER_TARGET_'))
    return workflowAuthorizationErrorKey(failure);
  return failure instanceof Error && /^[A-Z_]+$/.test(failure.message)
    ? failure.message
    : 'inspection.workflow.saveFailed';
}

function captureEditorCanvas(state: EditorWriteState) {
  const canvas = state.snapshotRef.current
    ? mergeWorkflow(state.snapshotRef.current(), state.workflow)
    : state.workflow;
  state.setWorkflow(canvas);
  return canvas;
}

function withoutCheckpoint(current: URLSearchParams) {
  const next = new URLSearchParams(current);
  next.delete('checkpoint');
  next.delete('proposal');
  return next;
}

function useWorkflowAcknowledgement(
  state: EditorWriteState,
  savedSignatureRef: { current: string },
  setNotice: (value: string) => void
) {
  const client = useQueryClient();
  const [search, setSearch] = useSearchParams();
  return (saved: WorkflowDraft, canvas: WorkflowJSON) => {
    savedSignatureRef.current = workflowDraftSignature(state.name, canvas);
    if (search.has('checkpoint') || search.has('proposal')) setSearch(withoutCheckpoint, { replace: true });
    state.setDraft(saved);
    client.setQueryData(inspectionQueryKeys.workflow(saved.id), saved);
    void client.invalidateQueries({ queryKey: inspectionQueryKeys.workflows() });
    setNotice('inspection.workflow.saved');
  };
}

function currentWriteAuthorization(
  mode: WriteMode,
  authorization: WorkflowAuthorizationGate,
  latest: MutableRefObject<EditorWriteState>,
  name: string,
  canvas: WorkflowJSON
): WorkflowAuthorizationGate {
  if (mode !== 'schedule') return authorization;
  const signature = workflowDraftSignature(name, canvas);
  return {
    ...authorization,
    isCurrent: () => {
      const state = latest.current;
      const current = state.snapshotRef.current
        ? mergeWorkflow(state.snapshotRef.current(), state.workflow)
        : state.workflow;
      return authorization.isCurrent() && workflowDraftSignature(state.name, current) === signature;
    }
  };
}

function useWriteFeedback() {
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  return {
    saving,
    busy,
    notice,
    error,
    setNotice,
    setError,
    begin: () => {
      saving.current = true;
      setBusy(true);
      setError(undefined);
      setNotice(undefined);
    },
    finish: () => {
      saving.current = false;
      setBusy(false);
    }
  };
}
function useLatestEditorState(state: EditorWriteState) {
  const latest = useRef(state);
  useLayoutEffect(() => {
    latest.current = state;
  });
  return latest;
}
