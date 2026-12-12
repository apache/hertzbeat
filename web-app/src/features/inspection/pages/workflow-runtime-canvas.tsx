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
import { useState, type ReactNode } from 'react';
import { WorkflowBrowserWorkspace } from './workflow-browser-workspace';
import type { RecordingDestination } from '../model/browser-recording';
import { Alert, Button, Spin } from 'antd';
import { useTranslation } from 'react-i18next';
import { useRuntimeView, type RuntimeView } from '../controller/use-runtime-view';
import { FlowgramPlanCanvas } from '../flowgram/flowgram-plan-canvas';
import { WorkflowReportModal } from './workflow-run-inspector';
import { WorkflowTrajectory } from './workflow-run-trajectory';
import { RuntimeToolbar } from './workflow-runtime-toolbar';
type RuntimeCanvasProps = {
  runId: string;
  back: () => void;
  backLabel?: string;
  recording?: RecordingDestination;
  initialTrajectory?: boolean;
};

export function WorkflowRuntimeCanvas({ runId, back, backLabel, recording, initialTrajectory }: RuntimeCanvasProps) {
  const { t } = useTranslation();
  const view = useRuntimeView(runId, initialTrajectory);
  const [browserOpen, setBrowserOpen] = useState<string>();
  const { run, canvas } = view;
  const openBrowser = () => setBrowserOpen(runId);
  const openRecording = recordingAction(recording, runId);
  const backAction = <Button onClick={back}>{backLabel ?? t('inspection.execution.backEdit')}</Button>;
  if (run.isPending) return <Spin />;
  if (run.isError || !run.data)
    return (
      <>
        <Alert type="error" message={t('inspection.execution.snapshotUnavailable')} />
        {backAction}
      </>
    );
  return (
    <>
      <div
        className="inspection-runtime__base"
        data-covered={Boolean(view.ui.trajectory)}
        aria-hidden={Boolean(view.ui.trajectory)}
      >
        <RuntimeToolbar
          view={view}
          backAction={backAction}
          openRecording={openRecording}
          recordingPending={Boolean(recording?.pending)}
          openBrowser={openBrowser}
        />
        {view.failed && <Alert type="error" message={t('inspection.execution.cancelFailed')} />}
        {[view.report, view.events, view.receipts].some(query => query.isError) && (
          <Alert type="error" message={t('inspection.execution.loadFailed')} />
        )}
        <div className="inspection-flow__workspace" data-runtime-canvas="true">
          {canvas ? (
            <FlowgramPlanCanvas
              key={`${runId}/${view.ui.reference ?? run.data.workflowRef}`}
              workflow={canvas}
              onChange={() => undefined}
              snapshotRef={view.snapshotRef}
              execution={view.execution}
            />
          ) : (
            <Alert type="info" message={t('inspection.workspace.noCanvas')} />
          )}
        </div>
      </div>
      <RuntimeOverlays view={view} backAction={backAction} openBrowser={openBrowser} />
      {browserOpen === runId && view.active && (
        <WorkflowBrowserWorkspace
          key={runId}
          runId={runId}
          readOnly={Boolean(openRecording)}
          close={() => setBrowserOpen(undefined)}
        />
      )}
    </>
  );
}
function RuntimeOverlays({
  view,
  backAction,
  openBrowser
}: {
  view: RuntimeView;
  backAction: ReactNode;
  openBrowser: () => void;
}) {
  const run = view.run.data!;
  const target = view.ui.report;
  return (
    <>
      {view.ui.trajectory && (
        <WorkflowTrajectory
          run={run}
          name={view.report.data?.name ?? run.workflowRef}
          entries={view.entries}
          evidenceStatus={trajectoryEvidenceStatus(view)}
          selected={view.ui.selected}
          select={value => view.update({ selected: value })}
          close={() => view.update({ trajectory: false })}
          backAction={backAction}
          openBrowser={view.active ? openBrowser : undefined}
          openReport={nodeRunId => view.update({ report: nodeRunId === undefined ? 'run' : { nodeRunId } })}
        />
      )}
      {target && (
        <WorkflowReportModal
          run={run}
          receipt={target === 'run' ? undefined : reportReceipt(view, target.nodeRunId)}
          close={() => view.update({ report: undefined })}
        />
      )}
    </>
  );
}

function reportReceipt({ receipts }: RuntimeView, nodeRunId: string) {
  if (receipts.isPending) return 'pending';
  return receipts.data?.find(item => item.action === 'report' && item.nodeRunId === nodeRunId) ?? 'unavailable';
}

function trajectoryEvidenceStatus({ report, events }: RuntimeView) {
  if (report.isError || events.isError) return 'error';
  return report.isPending || events.isPending ? 'pending' : 'success';
}

function recordingAction(recording: RecordingDestination | undefined, runId: string) {
  const open = recording?.open;
  return open ? () => void open(runId) : undefined;
}
