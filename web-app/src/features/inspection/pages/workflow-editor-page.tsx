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
import { AuthoringActions } from '../components/authoring-actions';
import { WorkflowEditorWorkspace } from './workflow-editor-workspace';
import styles from '../components/linear-workflow-editor.module.css';
import { hasGraphEditor } from '../flowgram/graph-definition';
import { ReadonlyWorkflowPage } from './readonly-workflow-page';
import { InspectionRecordingPanel } from './inspection-recording-workspace-page';
import { DirectRecordingDialog } from '../components/direct-recording-dialog';
import { WorkflowScheduleAuthorizationDialog } from '../components/workflow-schedule-authorization-dialog';
import { WorkflowAuthorizationDialog } from '../components/workflow-authorization-dialog';
import { executionState, executionTime, executionRevision } from '../model/workflow-presentation';

import { Button, Select, Spin } from 'antd';
import { RouteStateFrame } from '@/shared/route-state/route-state';
import { EditorActions, EditorRecordingActions } from './workflow-editor-actions';
import { useWorkflow, useWorkflowRuns, useEditorCheckpoint } from '../controller/use-workflow-queries';
import { useWorkflowEditor, useWorkflowEditorKey } from '../controller/use-workflow-editor';
import { useTranslation } from 'react-i18next';
import { checkpointFits, type EditorCheckpoint } from '../model/editor-checkpoint';
import { useParams, useSearchParams } from 'react-router-dom';
import type { WorkflowDraft } from '../model/workflow-contract';
import { linearSteps } from '../flowgram/linear-workflow';
import { WorkflowRuntimeCanvas } from './workflow-runtime-canvas';
import '../flowgram/workflow-runtime.css';
import { useMemo } from 'react';

export function WorkflowEditorPage() {
  const { inspectionId } = useParams();
  const editorKey = useWorkflowEditorKey(inspectionId);
  const { t } = useTranslation();
  const query = useWorkflow(inspectionId);
  const [search] = useSearchParams();
  const checkpointId = search.get('checkpoint') || '';
  const checkpoint = useEditorCheckpoint(checkpointId);
  const loading = inspectionId ? query.isPending : false;
  if (loading || (checkpointId && checkpoint.isPending)) return <Spin />;
  if (query.isError) return <RouteStateFrame kind="error" title={t('inspection.detailFailed')} />;
  if (executionOnly(query.data)) return <ReadonlyWorkflowPage workflow={query.data!} />;
  if (checkpointRejected(checkpointId, checkpoint.data, inspectionId, query.data))
    return <RouteStateFrame kind="error" title={t('inspection.checkpoint.restoreFailed')} />;
  return <WorkflowEditor key={editorKey} initial={query.data} checkpoint={checkpoint.data} />;
}
function executionOnly(workflow: WorkflowDraft | undefined) {
  return workflow && !hasGraphEditor(workflow.definitionJson);
}
function checkpointRejected(
  id: string,
  checkpoint: EditorCheckpoint | undefined,
  workflowId: string | undefined,
  workflow: WorkflowDraft | undefined
) {
  return id && !checkpointFits(checkpoint, workflowId, workflow?.draftVersion ?? 0);
}
function WorkflowEditor({
  initial,
  checkpoint
}: {
  initial: WorkflowDraft | undefined;
  checkpoint: EditorCheckpoint | undefined;
}) {
  const editor = useWorkflowEditor(initial, checkpoint);
  const { runId, viewRun, workflow } = editor;
  const steps = useMemo(() => linearSteps(workflow), [workflow]);
  return (
    <>
      {editor.recordingPanel.id && (
        <InspectionRecordingPanel
          key={editor.recordingPanel.visitKey}
          recordingId={editor.recordingPanel.id}
          handoff={editor.recordingPanel.handoff}
          onAssertionDirty={editor.setAssertionDirty}
          back={
            editor.recordingPanel.back ? () => editor.recordingPanel.back?.(editor.recording.candidate?.id) : undefined
          }
        />
      )}
      <section
        className={`inspection-flow__page ${styles.page}`}
        hidden={Boolean(editor.recordingPanel.id)}
        data-inspection-workspace="true"
      >
        <div className="inspection-flow__form">
          <DirectRecordingDialog
            state={editor.directRecording}
            onReopen={path => {
              editor.directRecording.close();
              editor.recordingPanel.open(path);
            }}
          />
          <WorkflowAuthorizationDialog state={editor.authorization} />
          <WorkflowScheduleAuthorizationDialog state={editor.scheduleAuthorization} />
          {!runId && <EditorActions editor={editor} />}
          <EditorSecondaryToolbar editor={editor} linear={Boolean(steps)} />
          {runId ? (
            <WorkflowRuntimeCanvas
              key={runId}
              runId={runId}
              back={() => viewRun(undefined)}
              initialTrajectory={!editor.canvasOpen && Boolean(steps)}
              recording={editor.recording}
            />
          ) : (
            <WorkflowEditorWorkspace editor={editor} steps={steps} />
          )}
        </div>
      </section>
    </>
  );
}

function EditorSecondaryToolbar({ editor, linear }: { editor: ReturnType<typeof useWorkflowEditor>; linear: boolean }) {
  const { t } = useTranslation();
  const { runId } = editor;
  const editingCanvas = !runId && editor.canvasOpen;
  return (
    <div className={styles.tools} data-editing={!runId}>
      {editingCanvas && linear && <Button onClick={editor.openSteps}>{t('inspection.linear.editSteps')}</Button>}
      {editingCanvas && <AuthoringActions busy={editor.busy || editor.trialUncertain} authoring={editor.authoring} />}
      <EditorRecordingActions editor={editor} />
      {!editor.draft && (
        <Button disabled={editor.busy} onClick={editor.directRecording.show}>
          {t('inspection.recorder.direct.entry')}
        </Button>
      )}
      <EditorHistory editor={editor} />
    </div>
  );
}

function EditorHistory({ editor }: { editor: ReturnType<typeof useWorkflowEditor> }) {
  const { t, i18n } = useTranslation();
  const runs = useWorkflowRuns(editor.historyWorkflowId);
  return (
    <Select
      aria-label={t('inspection.execution.history')}
      placeholder={t('inspection.execution.history')}
      value={editor.runId}
      allowClear
      className="inspection-flow__history-select"
      loading={runs.isFetching}
      onChange={editor.viewRun}
      options={(runs.data ?? []).map(run => ({
        value: run.id,
        label: `${executionTime(i18n.language, run.createdAt)} · ${executionState(t, run.status)} · ${executionRevision(t, run.workflowRef)}`
      }))}
    />
  );
}
