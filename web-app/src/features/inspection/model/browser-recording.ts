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
import { applyAuthoringProposal, type AuthoringDraft, type AuthoringProposal } from './authoring';
import { workflowDraftSignature } from './workflow-draft-signature';
import { validateRecordingImportGraph } from '../flowgram/graph-definition';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import {
  recordingHasDraftOnlySteps,
  recordingCanvasOrigin,
  withRecordingProfile,
  type ReplayProfile
} from './recording-replay-support';
import { MAX_RECORDED_ACTIONS } from './browser-step-budget';
import type { RecordedStep } from './browser-actions';
import type { RecordingAuthentication } from './recording-authentication';
import { recordingLoginProposal } from './recording-login-proposal';
import { applyReviewAssertion, type ReviewAssertion } from './browser-assertion';
export type { RecordedStep } from './browser-actions';
export type RecordingDestination = {
  initialOrigin?: string | undefined;
  open?: ((runId: string) => Promise<void>) | undefined;
  pending?: boolean;
  begin: () => void;
  targets: { id: string; label: string }[];
  insert: (steps: RecordedStep[], target: string) => void;
};
export const recordingDestinationTargets = (canvas: WorkflowJSON) =>
  canvas.nodes
    .filter(node => node.type === 'naturalCheck')
    .map(node => ({ id: node.id, label: String((node.data as { title?: string })?.title || node.id) }));
export type BrowserRecordingView = {
  initialOrigin?: string | undefined;
  phase: 'idle' | 'recording' | 'review' | 'inserted';
  steps: RecordedStep[];
  target: string;
  select: (value: string) => void;
  targets: RecordingDestination['targets'];
  error: string;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  insert: () => void;
  discard: () => void;
};

/** Import is atomic after wire validation; changed drafts fail before any edit. */
export function insertRecording(
  current: AuthoringDraft,
  base: AuthoringDraft,
  steps: RecordedStep[],
  checkId: string,
  id: string,
  authentication?: RecordingAuthentication,
  replayProfile?: ReplayProfile,
  assertion?: ReviewAssertion
) {
  if (recordingHasDraftOnlySteps(steps, false, recordingCanvasOrigin(base.canvas), replayProfile))
    throw new Error('inspection.recorder.draftOnly');
  if (!validRecordingSteps(steps, authentication)) throw new Error('inspection.browser.recording.invalid');
  if (workflowDraftSignature(current.name, current.canvas) !== workflowDraftSignature(base.name, base.canvas))
    throw new Error('inspection.authoring.conflict');
  const target = base.canvas.nodes.find(node => node.id === checkId && node.type === 'naturalCheck');
  const incoming = base.canvas.edges.filter(edge => edge.targetNodeID === checkId);
  if (!target || incoming.length !== 1) throw new Error('inspection.authoring.insertConflict');
  const login = recordingLoginProposal(base.canvas, authentication, id, checkId);
  const next = applyAuthoringProposal(
    current,
    base,
    {
      name: '',
      changes: login.changes,
      additions: [...login.additions, ...recordingStepAddition(steps, id, incoming[0]!.sourceNodeID)]
    },
    ''
  );
  if (assertion) {
    const check = next.after.canvas.nodes.find(node => node.id === checkId)!;
    check.data = applyReviewAssertion((check.data ?? {}) as Record<string, unknown>, assertion);
  }
  if (replayProfile) next.after.canvas = withRecordingProfile(next.after.canvas, replayProfile);
  preserveRecordingLayout(current.canvas, next.after.canvas, target.meta?.position?.x ?? 80);
  validateRecordingImportGraph(next.after.canvas, checkId);
  return next;
}

function preserveRecordingLayout(current: WorkflowJSON, after: WorkflowJSON, x: number) {
  const bottom = Math.max(
    0,
    ...current.nodes.map(node => (node.meta?.position?.y ?? 0) + (Number(node.meta?.size?.height) || 400))
  );
  let additions = 0;
  for (const node of after.nodes) {
    const original = current.nodes.find(item => item.id === node.id);
    // Recording import preserves the authored canvas; place its one new group below existing nodes.
    if (original?.meta) node.meta = structuredClone(original.meta);
    else if (original) delete node.meta;
    else node.meta = { position: { x, y: bottom + 80 + additions++ * 480 } };
  }
}

function recordingStepAddition(steps: RecordedStep[], id: string, afterNodeId: string): AuthoringProposal['additions'] {
  return steps.length
    ? [
        {
          id,
          afterNodeId,
          type: 'stepGroup',
          fields: { operations: steps.map(({ type, ...step }) => ({ kind: type, ...step })) }
        }
      ]
    : [];
}

function validRecordingSteps(steps: RecordedStep[], auth: RecordingAuthentication | undefined) {
  if (steps.length > MAX_RECORDED_ACTIONS) return false;
  if (steps.length) return true;
  return Boolean(auth?.credentialRef && auth.readyText && (auth.state === 'configured' || auth.state === 'complete'));
}
