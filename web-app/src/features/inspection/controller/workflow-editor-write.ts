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
import { validateWorkflowExecution } from '../model/workflow-execution-validation';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { applyWorkflowSchedule } from './workflow-schedule-write';
import type { WorkflowScheduleAuthorizationInput } from '../model/workflow-schedule-authorization';
import { publishWorkflow, saveWorkflow, executeWorkflow } from '../api/workflow-api';
import type { WorkflowDraft } from '../model/workflow-contract';
import type { EditorCheckpoint, EditorViewport } from '../model/editor-checkpoint';
import { compileGraphDefinition } from '../flowgram/graph-definition';
import { startDraftTrial, type TrialRecovery } from './workflow-draft-trial';
import type { WorkflowAuthorizationGate } from '../model/workflow-authorization';
export type EditorWriteResult = {
  saved?: WorkflowDraft;
  runId?: string;
  notice?: string;
  trialOwner?: string;
  checkpoint?: EditorCheckpoint;
  sourceRecordingId?: string;
};
export type WriteMode = 'save' | 'authorize' | 'publish' | 'run' | 'schedule' | 'trial';
export async function writeWorkflow(
  mode: WriteMode,
  name: string,
  canvas: WorkflowJSON,
  draft: WorkflowDraft | undefined,
  acknowledged: (value: WorkflowDraft) => void,
  trialOwner: string | undefined,
  viewport: EditorViewport | undefined,
  recovery: TrialRecovery,
  authorization: WorkflowAuthorizationGate,
  scheduleConfirm?: (input: WorkflowScheduleAuthorizationInput) => Promise<boolean>
): Promise<EditorWriteResult> {
  requireCurrentAuthorization(authorization);
  if (mode === 'trial') {
    const trial = await startDraftTrial(name, canvas, draft, trialOwner, viewport, recovery, authorization.start);
    return { runId: trial.run.id, trialOwner: trial.run.workflowId, checkpoint: trial.checkpoint };
  }
  const options = ['save', 'authorize'].includes(mode) ? undefined : validateWorkflowExecution(canvas);
  const definition = compileGraphDefinition(canvas);
  const saved = await saveWorkflow(name, definition, previousDraft(draft, trialOwner));
  requireCurrentAuthorization(authorization);
  acknowledged(saved);
  if (mode === 'save') return { saved, notice: 'inspection.workflow.saved' };
  if (!(await authorization.future(saved))) return { saved, notice: 'inspection.authorization.draftRetained' };
  requireCurrentAuthorization(authorization);
  if (mode === 'authorize') return { saved, notice: 'inspection.authorization.saved' };
  const inputs = (JSON.parse(saved.definitionJson) as ReturnType<typeof compileGraphDefinition>).graph.defaultInputs;
  const version = await publishWorkflow(saved);
  requireCurrentAuthorization(authorization);
  const published = { ...saved, publishedVersion: version.version };
  acknowledged(published);
  const { start, timeout } = options!;
  if (mode === 'run') {
    const run = await executeWorkflow(version.reference, inputs, timeout);
    return { saved: published, runId: run.id, notice: 'inspection.workflow.saved' };
  }
  if (mode === 'schedule') {
    const configured = await applyWorkflowSchedule(
      saved.id,
      saved.name,
      {
        workflowRef: version.reference,
        enabled: start?.scheduleEnabled === true,
        intervalMs: Number(start?.intervalSeconds ?? 60) * 1000,
        inputsJson: JSON.stringify(inputs),
        timeoutMs: timeout
      },
      authorization.isCurrent,
      scheduleConfirm
    );
    return {
      saved: published,
      notice: scheduleResultNotice(configured)
    };
  }
  return { saved: published, notice: 'inspection.workflow.saved' };
}

function requireCurrentAuthorization(authorization: WorkflowAuthorizationGate) {
  if (!authorization.isCurrent()) throw new Error('BROWSER_TARGET_REVIEW_STALE');
}

function previousDraft(draft: WorkflowDraft | undefined, trialOwner: string | undefined) {
  return draft ?? (trialOwner ? { id: trialOwner, draftVersion: 0 } : undefined);
}

function scheduleResultNotice(configured: { dispatchEnabled: boolean } | undefined) {
  if (!configured) return 'inspection.schedule.authorization.cancelled';
  return configured.dispatchEnabled ? 'inspection.schedule.applied' : 'inspection.schedule.processOff';
}
