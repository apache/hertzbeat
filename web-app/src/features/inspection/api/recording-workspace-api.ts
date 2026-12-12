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
import { z } from 'zod';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import { recordedStepSchema } from './browser-action-schema';
import { parseWorkspaceReply } from './browser-workspace-api';
import type { RecordingContent, RecordingDraft, RecordingRecovery } from '../model/recording-workspace';
import type { WorkspaceAction } from '../model/browser-workspace';
import { MAX_RECORDED_ACTIONS } from '../model/browser-step-budget';
import { savedRecordingAuthenticationSchema } from './recording-authentication-schema';
import type { RecordingSessionInput, RecordingCredentialInput } from '../model/recording-authentication';
import { assertionModes, reviewAssertionError, type ReviewAssertion } from '../model/browser-assertion';

const reviewAssertion = z
  .object({ type: z.enum(assertionModes), target: z.string(), value: z.string().optional() })
  .strict()
  .refine(assertion => !reviewAssertionError(assertion));
const steps = z.array(recordedStepSchema).max(MAX_RECORDED_ACTIONS);
const recording = z
  .object({
    sourceCheckpointId: z.string().uuid(),
    sourceRevision: z.number().int().positive(),
    runId: z.string().uuid(),
    scope: z.string().regex(/^[A-Za-z0-9:_-]{0,200}$/),
    phase: z.enum(['idle', 'recording', 'review', 'interrupted', 'returned', 'imported']),
    steps,
    captureSteps: steps,
    sourceReplayProfile: z.enum(['authorized-site-v1', 'strict']).optional(),
    originAware: z.boolean().optional(),
    targetNodeId: z.string().max(128),
    reviewAssertion: reviewAssertion.optional(),
    returnId: z.string().uuid().optional(),
    importedCheckpointId: z.string().uuid().optional(),
    errorCode: z
      .string()
      .regex(/^[A-Z][A-Z_0-9]{0,79}$/)
      .optional(),
    lastCommandId: z.string().max(64).optional(),
    authentication: savedRecordingAuthenticationSchema.optional(),
    direct: z
      .object({
        initialClaim: z.boolean().optional(),
        targetUrl: z.string().max(2048),
        collectorIdentity: z.string().max(128),
        state: z.enum(['new', 'starting', 'started', 'interrupted', 'closed']),
        restarts: z.unknown().optional(),
        expiresAt: z.number().int().positive().max(8640000000000000).optional()
      })
      .strict()
      .optional()
  })
  .strict()
  .refine(value => !value.reviewAssertion || Boolean(value.targetNodeId.trim()))
  .refine(
    value =>
      !value.authentication || value.authentication.afterStep <= Math.max(value.steps.length, value.captureSteps.length)
  ) satisfies z.ZodType<RecordingContent>;
const content = z
  .object({
    name: z.string().max(100),
    nodeId: z.string().max(128),
    canvas: z.custom<WorkflowJSON>(
      value =>
        typeof value === 'object' &&
        value !== null &&
        'nodes' in value &&
        Array.isArray(value.nodes) &&
        'edges' in value &&
        Array.isArray(value.edges)
    ),
    viewport: z.object({ zoom: z.number(), scrollX: z.number(), scrollY: z.number() }).optional(),
    authoring: z
      .object({ instruction: z.string(), model: z.string(), vision: z.string(), scope: z.string() })
      .optional(),
    recording
  })
  .strict();
const wire = z
  .object({
    id: z.string().uuid(),
    revision: z.number().int().positive(),
    workflowId: z.string().uuid().nullable(),
    baseDraftVersion: z.number().int().nonnegative(),
    updatedAt: z.number(),
    editorJson: z.string().max(262144)
  })
  .strict();
export function parseRecordingDraft(value: unknown): RecordingDraft {
  const { editorJson, ...meta } = wire.parse(value);
  const { viewport, authoring, ...parsed } = content.parse(JSON.parse(editorJson));
  return { ...meta, content: { ...parsed, ...(viewport ? { viewport } : {}), ...(authoring ? { authoring } : {}) } };
}
const recovery = z
  .object({
    revision: z.number().int().positive(),
    steps,
    targetNodeId: z.string().max(128),
    scope: z.string().regex(/^[A-Za-z0-9:_-]{0,200}$/),
    outcomeUnknown: z.boolean().optional(),
    pendingStep: recordedStepSchema.optional()
  })
  .strict();
export const parseRecordingRecovery = (value: unknown): RecordingRecovery => recovery.parse(value);
export const parseRecordingRecoveryBranch = (value: unknown) =>
  z.object({ updatedAt: z.number().int().nonnegative(), content: recovery }).strict().parse(value);
export const parseRecordingSteps = (value: unknown) => steps.parse(value);
const recordingWorkspaceApiPath = '/api/inspection-workflows/recordings';
const path = (id: string) => `${recordingWorkspaceApiPath}/${encodeURIComponent(id)}`;
export { path as recordingWorkspacePath };
export const loadRecording = (id: string) => apiMessageGet(path(id)).then(parseRecordingDraft);
export type DirectRecordingStart = {
  requestId: string;
  clientId?: string;
  targetUrl: string;
  collectorIdentity: string;
  editorJson: string;
};
export const startDirectRecording = (input: DirectRecordingStart) =>
  apiMessagePostWithErrorEnvelope(`${recordingWorkspaceApiPath}/direct`, input, { timeoutMs: 75000 }).then(
    parseRecordingDraft
  );
export const loadRecordingExecutors = () =>
  apiMessageGet(`${recordingWorkspaceApiPath}/executors`).then(value =>
    z
      .array(
        z
          .object({ collectorIdentity: z.string().max(128), ready: z.boolean(), reasonCode: z.string().nullish() })
          .strict()
      )
      .max(32)
      .parse(value)
  );
export const closeDirectRecording = (id: string, clientId: string, expectedRevision: number) =>
  apiMessagePostWithErrorEnvelope(`${path(id)}/close`, { clientId, expectedRevision }, { timeoutMs: 15000 }).then(
    parseRecordingDraft
  );
export type RecordingRestartRequest = { requestId: string; clientId: string; expectedRevision: number };
export const restartDirectRecording = (id: string, input: RecordingRestartRequest) =>
  apiMessagePostWithErrorEnvelope(`${path(id)}/restart`, input, { timeoutMs: 75000 }).then(parseRecordingDraft);
export const loadRecordingScopes = (id: string) =>
  apiMessageGet(`${path(id)}/scopes`).then(value => z.array(z.string()).max(8).parse(value));
export const createRecording = (sourceCheckpointId: string, sourceRevision: number, runId: string, requestId: string) =>
  apiMessagePostWithErrorEnvelope(recordingWorkspaceApiPath, {
    sourceCheckpointId,
    sourceRevision,
    runId,
    requestId
  }).then(parseRecordingDraft);
export const reviseRecording = (
  id: string,
  action: 'claim' | 'ready' | 'reopen' | 'interrupt',
  expectedRevision: number,
  clientId: string
) => apiMessagePostWithErrorEnvelope(`${path(id)}/${action}`, { expectedRevision, clientId }).then(parseRecordingDraft);
export const editRecording = (id: string, clientId: string, value: RecordingRecovery) =>
  apiMessagePostWithErrorEnvelope(`${path(id)}/edit`, {
    expectedRevision: value.revision,
    clientId,
    stepsJson: JSON.stringify(value.steps),
    targetNodeId: value.targetNodeId,
    scope: value.scope,
    ...(value.replayProfile ? { replayProfile: value.replayProfile } : {})
  }).then(parseRecordingDraft);
export const saveRecordingAssertion = (
  id: string,
  clientId: string,
  expectedRevision: number,
  targetNodeId: string,
  assertion: ReviewAssertion
) =>
  apiMessagePostWithErrorEnvelope(`${path(id)}/assertion`, {
    clientId,
    expectedRevision,
    targetNodeId,
    assertion
  }).then(parseRecordingDraft);
export const acknowledgeRecording = (id: string, returnId: string, checkpointId: string) =>
  apiMessagePostWithErrorEnvelope(`${path(id)}/acknowledge`, { returnId, checkpointId }).then(parseRecordingDraft);
export type RecordingSessionRequest = RecordingSessionInput & {
  clientId: string;
  requestId: string;
  expectedRevision: number;
};
export const saveRecordingSession = (id: string, input: RecordingSessionRequest) =>
  apiMessagePostWithErrorEnvelope(`${path(id)}/session`, input, { timeoutMs: 15000 }).then(parseRecordingDraft);
export async function recordingCommand(
  id: string,
  input: {
    clientId: string;
    scope: string;
    id: string;
    action: WorkspaceAction;
    originAware?: boolean;
    origin?: string;
    documentId?: string;
    target?: string | undefined;
    frameId?: string | undefined;
    value?: string | undefined;
  }
) {
  const result = z
    .object({ reply: z.unknown(), draft: z.unknown() })
    .strict()
    .parse(await apiMessagePostWithErrorEnvelope(`${path(id)}/commands`, input, { timeoutMs: 125000 }));
  return { reply: parseWorkspaceReply(result.reply), draft: parseRecordingDraft(result.draft) };
}

export const bindRecordingCredential = (
  id: string,
  input: RecordingCredentialInput & { clientId: string; expectedRevision: number }
) => apiMessagePostWithErrorEnvelope(`${path(id)}/credential`, input).then(parseRecordingDraft);
