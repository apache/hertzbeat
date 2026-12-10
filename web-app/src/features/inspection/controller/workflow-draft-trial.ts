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
import { ApiMessageError } from '@/core/http/api-message';
import { loadWorkflowRun, trialWorkflow } from '../api/workflow-api';
import type { EditorCheckpointWrite } from './editor-checkpoint-writer';
import { compileGraphDefinition } from '../flowgram/graph-definition';
import type { WorkflowDraft } from '../model/workflow-contract';
import { readCheckpoint, type EditorCheckpoint, type EditorViewport } from '../model/editor-checkpoint';
import type { WorkflowAuthorizationGate } from '../model/workflow-authorization';

export type TrialRecovery = {
  pending?: EditorCheckpoint | undefined;
  createCheckpoint: (input: TrialCheckpointInput) => Promise<EditorCheckpoint>;
  unresolved: () => boolean;
  prepared: (checkpoint: EditorCheckpoint) => void;
  clear: () => void;
};
export type TrialCheckpointInput = Omit<EditorCheckpointWrite, 'editorSessionId' | 'previous'>;
export async function startDraftTrial(
  name: string,
  canvas: WorkflowJSON,
  draft: WorkflowDraft | undefined,
  trialOwner: string | undefined,
  viewport: EditorViewport | undefined,
  recovery: TrialRecovery,
  reviewStart: WorkflowAuthorizationGate['start']
) {
  if (recovery.pending) {
    const run = await findAcceptedTrial(recovery.pending.id);
    if (run) return { run, checkpoint: recovery.pending };
  }
  if (!recovery.pending && !recovery.unresolved()) {
    validateWorkflowExecution(canvas);
    compileGraphDefinition(canvas);
  }
  const checkpoint =
    recovery.pending ??
    (await recovery.createCheckpoint({
      workflowId: draft?.id,
      baseDraftVersion: draft?.draftVersion ?? 0,
      content: { name, canvas, nodeId: '', ...(viewport ? { viewport } : {}) }
    }));
  // Retries must compile the submitted snapshot, not its migrated editor representation.
  const content = readCheckpoint(checkpoint, { migrateBudget: false });
  validateWorkflowExecution(content.canvas);
  const definition = compileGraphDefinition(content.canvas);
  const startReviewId = await reviewTrialStart(checkpoint, definition, trialOwner, recovery, reviewStart);
  // Persist the recovery URL before any run admission. A retry uses this exact submitted snapshot.
  recovery.prepared(checkpoint);
  return submitCheckpoint(checkpoint, definition, trialOwner, recovery, startReviewId);
}

async function reviewTrialStart(
  checkpoint: EditorCheckpoint,
  definition: ReturnType<typeof compileGraphDefinition>,
  trialOwner: string | undefined,
  recovery: TrialRecovery,
  reviewStart: WorkflowAuthorizationGate['start']
) {
  try {
    const reviewId = await reviewStart({
      workflowId: checkpoint.workflowId ?? trialOwner ?? null,
      expectedDraftVersion: checkpoint.baseDraftVersion,
      definitionJson: JSON.stringify(definition),
      inputsJson: JSON.stringify(definition.graph.defaultInputs)
    });
    if (!reviewId) throw new Error('BROWSER_TARGET_START_CANCELLED');
    return reviewId;
  } catch (error) {
    // No admission was sent for a fresh checkpoint. An earlier uncertain attempt retains its identity.
    if (!recovery.pending) recovery.clear();
    throw error;
  }
}

async function submitCheckpoint(
  checkpoint: EditorCheckpoint,
  definition: ReturnType<typeof compileGraphDefinition>,
  trialOwner: string | undefined,
  recovery: TrialRecovery,
  startReviewId: string
) {
  const { timeout } = validateWorkflowExecution(readCheckpoint(checkpoint, { migrateBudget: false }).canvas);
  const owner = checkpoint.workflowId ?? trialOwner;
  try {
    const run = await trialWorkflow(
      readCheckpoint(checkpoint).name,
      definition,
      definition.graph.defaultInputs,
      timeout,
      owner ? { id: owner, draftVersion: checkpoint.baseDraftVersion } : undefined,
      checkpoint.id,
      startReviewId
    );
    return { run, checkpoint };
  } catch (error) {
    // A validated rejection did not admit a run. Transport/5xx/conflict outcomes stay recoverable.
    if (error instanceof ApiMessageError && error.status === 400) recovery.clear();
    throw error;
  }
}

async function findAcceptedTrial(id: string) {
  try {
    return await loadWorkflowRun(id);
  } catch (error) {
    if (error instanceof ApiMessageError && error.status === 404) return undefined;
    throw error;
  }
}
