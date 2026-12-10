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
import { useEditorRecordingPanel } from './use-editor-recording-panel';
import { useDirectRecording } from './use-direct-recording';
import type { useEditorDraft } from './use-editor-draft';
import { mergeWorkflow } from '../flowgram/workflow';
import { useWorkflowRecording } from './use-workflow-recording';
import { useWorkflowRecordingTab } from './use-workflow-recording-tab';
import type { RecordingTabOptions } from './recording-tab-operations';
import type { AuthoringDraft } from '../model/authoring';

function useEditorRecording(
  options: Omit<RecordingTabOptions, 'accept'> & { replace: (value: AuthoringDraft, checkId?: string) => void }
) {
  const recording = useWorkflowRecording({
    snapshot: options.snapshot,
    version: options.version,
    blocked: options.blocked,
    replace: options.replace
  });
  const tab = useWorkflowRecordingTab({ ...options, accept: recording.accept });
  return { ...recording, ...tab, error: tab.error || recording.error };
}

export function useEditorRecordings(
  state: ReturnType<typeof useEditorDraft>,
  runId: string | undefined,
  viewRun: (id?: string) => void,
  blocked: () => boolean,
  markRecoverable: (value: AuthoringDraft) => void
) {
  const workflowId = state.draft?.id;
  const recordingPanel = useEditorRecordingPanel();
  const shared = {
    showWorkspace: recordingPanel.open,
    snapshot: () => editorSnapshot(state, runId),
    blocked
  };
  const recording = useEditorRecording({
    ...shared,
    workflowId,
    version: state.draft?.draftVersion ?? 0,
    content: () => recordingContent(state),
    replace: state.replace,
    imported: checkpoint => {
      markRecoverable(checkpoint);
      if (runId) viewRun(undefined);
    }
  });
  const directRecording = useDirectRecording({
    ...shared,
    enabled: !workflowId,
    freshCanvas: !state.draft && !state.restored ? state.initialCanvas : undefined,
    viewport: state.getViewport,
    replace: value => {
      state.replace(value);
      markRecoverable(value);
    },
    adopt: recording.adopt,
    blocked: () => shared.blocked() || recording.pending
  });
  return { recordingPanel, recording, directRecording };
}

function editorSnapshot(state: ReturnType<typeof useEditorDraft>, runId: string | undefined) {
  return {
    name: state.name,
    canvas:
      !runId && state.snapshotRef.current ? mergeWorkflow(state.snapshotRef.current(), state.workflow) : state.workflow
  };
}
function recordingContent(state: ReturnType<typeof useEditorDraft>) {
  const viewport = state.getViewport();
  return { name: state.name, canvas: state.workflow, nodeId: '', ...(viewport ? { viewport } : {}) };
}
