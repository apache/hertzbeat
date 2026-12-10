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
import { apiMessageGet, apiMessagePost, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import { apiFetch } from '@/core/http/http-client';

const path = '/api/inspection-workflows';
const draft = z.object({
  id: z.string().uuid(),
  name: z.string(),
  draftVersion: z.number(),
  publishedVersion: z.number(),
  definitionJson: z.string()
});
const published = z.object({
  reference: z.string(),
  workflowId: z.string(),
  version: z.number(),
  name: z.string(),
  snapshotJson: z.string(),
  createdAt: z.number()
});
const run = z.object({
  id: z.string().uuid(),
  workflowId: z.string(),
  workflowRef: z.string(),
  status: z.string(),
  snapshotJson: z.string(),
  inputsJson: z.string(),
  timeoutMs: z.number(),
  outputsJson: z.string().nullable(),
  errorCode: z.string().nullable(),
  processCleaned: z.boolean(),
  cancelRequested: z.boolean(),
  createdAt: z.number(),
  startedAt: z.number().nullable(),
  finishedAt: z.number().nullable()
});
const receipt = z.object({
  nodeRunId: z.string(),
  nodeId: z.string(),
  action: z.string(),
  state: z.string(),
  detailJson: z.string(),
  createdAt: z.number(),
  finishedAt: z.number().nullable()
});
import type { WorkflowDraft } from '../model/workflow-contract';
export type { WorkflowDraft } from '../model/workflow-contract';
export const loadWorkflows = () => apiMessageGet(path).then(value => z.array(draft).parse(value));
export const loadWorkflow = (id: string) =>
  apiMessageGet(`${path}/${encodeURIComponent(id)}`).then(value => draft.parse(value));
export const loadWorkflowVersion = (reference: string) =>
  apiMessageGet(`${path}/versions/${encodeURIComponent(reference)}`).then(value => published.parse(value));
export const saveWorkflow = (
  name: string,
  definition: unknown,
  previous?: Pick<WorkflowDraft, 'id' | 'draftVersion'>
) =>
  apiMessagePost(previous ? `${path}/${previous.id}/draft` : path, {
    name,
    definitionJson: JSON.stringify(definition),
    expectedVersion: previous?.draftVersion ?? 0
  }).then(value => draft.parse(value));
export const publishWorkflow = (draft: WorkflowDraft) =>
  apiMessagePostWithErrorEnvelope(`${path}/${draft.id}/versions`, { expectedDraftVersion: draft.draftVersion }).then(
    value => published.parse(value)
  );
export const executeWorkflow = (reference: string, inputs: unknown, timeoutMs: number) =>
  apiMessagePostWithErrorEnvelope(`${path}/versions/${encodeURIComponent(reference)}/runs`, {
    inputsJson: JSON.stringify(inputs),
    timeoutMs
  }).then(value => run.parse(value));
export const trialWorkflow = (
  name: string,
  definition: unknown,
  inputs: unknown,
  timeoutMs: number,
  previous: Pick<WorkflowDraft, 'id' | 'draftVersion'> | undefined,
  clientRequestId: string,
  startReviewId?: string
) =>
  apiMessagePostWithErrorEnvelope(`${path}/draft-runs`, {
    clientRequestId,
    ...(startReviewId ? { startReviewId } : {}),
    workflowId: previous?.id ?? null,
    expectedDraftVersion: previous?.draftVersion ?? 0,
    name,
    definitionJson: JSON.stringify(definition),
    inputsJson: JSON.stringify(inputs),
    timeoutMs
  }).then(value => run.parse(value));
export const loadWorkflowRuns = (id: string) =>
  apiMessageGet(`${path}/${encodeURIComponent(id)}/runs`).then(value => z.array(run).parse(value));
export const loadWorkflowRun = (id: string) =>
  apiMessageGet(`${path}/runs/${encodeURIComponent(id)}`).then(value => run.parse(value));
export const loadWorkflowActions = (id: string) =>
  apiMessageGet(`${path}/runs/${encodeURIComponent(id)}/actions`).then(value => z.array(receipt).parse(value));
export const cancelWorkflowRun = (id: string) =>
  apiMessagePost(`${path}/runs/${encodeURIComponent(id)}/cancel`, {}).then(value => run.parse(value));
export async function loadWorkflowArtifact(runId: string, artifact: string) {
  const response = await apiFetch(
    `${path}/runs/${encodeURIComponent(runId)}/artifact?file=${encodeURIComponent(artifact)}`
  );
  if (!response.ok) throw new Error('ARTIFACT_UNAVAILABLE');
  return response.blob();
}

export const loadInspectionMailReceivers = () =>
  apiMessageGet('/api/notice/receivers/all').then(value =>
    z
      .array(z.object({ id: z.number(), name: z.string(), type: z.number() }))
      .parse(value)
      .filter(receiver => receiver.type === 1)
  );
