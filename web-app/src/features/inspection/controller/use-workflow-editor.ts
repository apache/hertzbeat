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
import { practiceEditorStage } from '../model/inspection-practice';
import { useSession } from '@/core/auth/session-context';
import { workspaceOwner } from '../model/workspace-authoring';
import { useEditorDraft } from './use-editor-draft';
import { useEditorRecordings } from './use-editor-recording';
import { useDraftTrialRecovery } from './use-draft-trial-recovery';
import { useRef, useState, useLayoutEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useEditorCheckpointHandoff } from './use-editor-checkpoint-handoff';
import type { EditorCheckpoint } from '../model/editor-checkpoint';
import type { WorkflowDraft } from '../model/workflow-contract';
import { mergeWorkflow } from '../flowgram/workflow';
import { useWorkflowUnsavedNavigation } from './use-workflow-unsaved-navigation';
import { workflowDraftSignature } from '../model/workflow-draft-signature';
import { useWorkflowWriteState } from './use-workflow-write-state';
import { useWorkflowWriteNavigation } from './use-workflow-write-navigation';
import { workflowAuthorizationSource } from '../model/workflow-authorization';
export function useWorkflowEditorKey(inspectionId: string | undefined) {
  const { session } = useSession();
  return `${workspaceOwner(session)}:${inspectionId ?? 'new'}`;
}
type EditorRun = { id: string | undefined; trialSearch?: URLSearchParams | undefined };

export function useWorkflowEditor(initial: WorkflowDraft | undefined, checkpoint?: EditorCheckpoint) {
  const [search, setSearch] = useSearchParams();
  const [run, setRun] = useState<EditorRun>(() => ({ id: search.get('run') ?? undefined }));
  const runId = run.id;
  const [trialOwner, setTrialOwner] = useState<string | undefined>(search.get('trial') ?? undefined);
  const recovery = useDraftTrialRecovery(checkpoint);
  const state = useEditorDraft(initial, checkpoint, search);
  const reveal = useWorkflowWriteNavigation(
    Boolean(initial),
    setTrialOwner,
    (id, trialSearch) => setRun({ id, trialSearch }),
    state.canvasOpen
  );
  const handoff = useEditorCheckpointHandoff({ ...state, checkpoint });
  const { savedSignature, setAssertionDirty, markRecoverable } = useSavedEditorNavigation(
    state,
    runId,
    handoff,
    initial,
    recovery,
    search.has('recording')
  );
  const navigation = useLocation();
  const sourceRecordingId = useRef(workflowAuthorizationSource(navigation.state));
  const readSourceRecording = () => sourceRecordingId.current;
  const write = useWorkflowWriteState(state, recovery, savedSignature, trialOwner, reveal, readSourceRecording);
  const viewRun = editorRunNavigation(state, run, setRun, setSearch);
  const { recordingPanel, recording, directRecording } = useEditorRecordings(
    state,
    runId,
    viewRun,
    () => write.pending() || handoff.pending() || recovery.uncertain,
    markRecoverable
  );
  useLayoutEffect(() => {
    sourceRecordingId.current = recording.candidate?.id ?? workflowAuthorizationSource(navigation.state);
  }, [recording.candidate?.id, navigation.state]);
  const practice = practiceEditorStage(recording.candidate, state.workflow);
  const writeBlocked = () => handoff.pending() || recording.pending || directRecording.pending;
  return {
    ...state,
    practice,
    recording,
    directRecording,
    recordingPanel,
    setAssertionDirty,
    handoff: guardTrialNavigation(handoff, recovery.uncertain, write),
    trialUncertain: recovery.uncertain,
    runId,
    viewRun,
    ...write,
    busy: [write.busy, recording.pending, directRecording.pending].some(Boolean),
    save: (mode: Parameters<typeof write.save>[0]) =>
      writeBlocked() || (mode === 'trial' && practice === 'pending' && !recovery.uncertain)
        ? Promise.resolve()
        : write.save(mode),
    error: (handoff.pending() ? handoff.error : undefined) ?? write.error ?? handoff.error,
    historyWorkflowId: state.draft?.id ?? trialOwner ?? ''
  };
}

function useSavedEditorNavigation(
  state: ReturnType<typeof useEditorDraft>,
  runId: string | undefined,
  handoff: ReturnType<typeof useEditorCheckpointHandoff>,
  initial: WorkflowDraft | undefined,
  trial: ReturnType<typeof useDraftTrialRecovery>,
  recordingCheckpoint: boolean
) {
  const [assertionDirty, setAssertionDirty] = useState(false);
  const [initialSignature] = useState(() => {
    const baseline =
      recordingCheckpoint && state.restored
        ? state.restored
        : { name: initial?.name ?? '', canvas: state.initialCanvas };
    return workflowDraftSignature(baseline.name, baseline.canvas);
  });
  const savedSignature = useRef(initialSignature);
  useWorkflowUnsavedNavigation(
    () => {
      const current =
        !runId && state.snapshotRef.current
          ? mergeWorkflow(state.snapshotRef.current(), state.workflow)
          : state.workflow;
      return (
        !handoff.leaving.current &&
        (handoff.pending() ||
          trial.unresolved() ||
          assertionDirty ||
          workflowDraftSignature(state.name, current) !== savedSignature.current)
      );
    },
    handoff.pending()
      ? { queryKey: 'checkpoint', pending: handoff.pending }
      : {
          queryKey: 'checkpoint',
          pending: trial.unresolved,
          formQueryKey: assertionDirty ? 'workspaceRecording' : undefined,
          allowQueryChange: value => !trial.unresolved() || value === trial.pending.current?.id
        }
  );
  return {
    savedSignature,
    setAssertionDirty,
    markRecoverable: (value: { name: string; canvas: typeof state.workflow }) => {
      savedSignature.current = workflowDraftSignature(value.name, value.canvas);
    }
  };
}

function editorRunNavigation(
  state: ReturnType<typeof useEditorDraft>,
  run: EditorRun,
  setRun: (run: EditorRun) => void,
  setSearch: ReturnType<typeof useSearchParams>[1]
) {
  const viewRun = (id: string | undefined) => {
    if (!run.id) state.captureCanvas();
    setRun({ id, trialSearch: id ? run.trialSearch : undefined });
    setSearch(
      current => {
        // Back can be clicked while the router is still rendering the URL from before trial admission.
        const next = new URLSearchParams(run.trialSearch && current.get('run') !== run.id ? run.trialSearch : current);
        if (id) next.set('run', id);
        else next.delete('run');
        return next;
      },
      { replace: true }
    );
  };
  return viewRun;
}

function guardTrialNavigation(
  handoff: ReturnType<typeof useEditorCheckpointHandoff>,
  uncertain: boolean,
  write: ReturnType<typeof useWorkflowWriteState>
) {
  const guard = (open: (id: string) => void) => (id: string) => {
    if (write.pending()) return;
    if (uncertain) write.setError('inspection.workflow.trialUncertain');
    else open(id);
  };
  return {
    ...handoff,
    openCredentials: guard(handoff.openCredentials),
    openSessions: guard(handoff.openSessions),
    openModels: guard(handoff.openModels)
  };
}
