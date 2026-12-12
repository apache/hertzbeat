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

export const INSPECTION_CATALOG_PAGE_SIZE = 10;
export type WorkflowDraft = {
  id: string;
  name: string;
  draftVersion: number;
  publishedVersion: number;
  definitionJson: string;
};
export type WorkflowRun = {
  id: string;
  workflowId: string;
  workflowRef: string;
  status: string;
  snapshotJson: string;
  inputsJson: string;
  timeoutMs: number;
  outputsJson: string | null;
  errorCode: string | null;
  processCleaned: boolean;
  cancelRequested: boolean;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
};
export type ActionReceipt = {
  nodeRunId: string;
  nodeId: string;
  action: string;
  state: string;
  detailJson: string;
  createdAt: number;
  finishedAt: number | null;
};
const receiptFields = [
  'invocationId',
  'parentInvocationId',
  'executionScopeId',
  'modelProfile',
  'workflowRef',
  'collector',
  'callType',
  'callerNodeId',
  'outcome',
  'replayProfile',
  'htmlArtifactRef',
  'jsonArtifactRef',
  'receiverId',
  'errorCode'
] as const;
const budgetFields = ['runDeadline', 'runRemainingMs', 'nodeTimeoutMs', 'cleanupReserveMs', 'actionTimeoutMs'] as const;
const browserFields = [
  'runId',
  'passed',
  'failureKind',
  'durationMs',
  'screenshotAvailable',
  'executionMode',
  'stage',
  'reportStatus',
  'artifactStatus',
  'cleanupStatus',
  'configRevision',
  'screenshotRunId',
  'modelRequestsUsed',
  'modelRequestBudget',
  'locatorCacheStatus'
] as const;
const browserStepFields = ['index', 'type', 'status', 'durationMs', 'failureKind'] as const;
const outputFields = ['passed', 'artifactRef', 'durationMs', 'delivery', 'saved', 'receiptRef'] as const;
const deliveryFields = ['state', 'errorCode', 'transport'] as const;
export const workflowIsActive = (status: string | undefined) => ['QUEUED', 'RUNNING'].includes(status ?? '');
export function receiptDetail(receipt: ActionReceipt): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(receipt.detailJson);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
export function receiptTechnicalDetail(receipt: ActionReceipt): Record<string, unknown> {
  const detail = receiptDetail(receipt);
  const projected = projectScalarFields(detail, receiptFields);
  addProjectedObject(projected, 'budget', projectScalarFields(detail.budget, budgetFields));
  addProjectedObject(projected, 'browser', projectBrowser(detail.browser));
  addProjectedObject(projected, 'outputs', projectScalarFields(detail.outputs, outputFields));
  addProjectedObject(projected, 'delivery', projectScalarFields(detail.delivery, deliveryFields));
  return projected;
}
export function receiptFiles(receipt: ActionReceipt): string[] {
  const detail = receiptDetail(receipt);
  const outputs = projectScalarFields(detail.outputs, ['artifactRef', 'receiptRef']);
  return [...new Set([...Object.values(outputs), detail.htmlArtifactRef, detail.jsonArtifactRef])].filter(
    (value): value is string => typeof value === 'string' && /^[a-f0-9-]{36}\.(png|json|eml|html)$/.test(value)
  );
}

function projectBrowser(value: unknown): Record<string, unknown> | undefined {
  const projected = projectScalarFields(value, browserFields);
  if (!isRecord(value)) return projected;
  const steps = projectArray(value.steps, step => projectScalarFields(step, browserStepFields));
  if (steps) projected.steps = steps;
  return Object.keys(projected).length ? projected : undefined;
}

function projectScalarFields(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const projected: Record<string, unknown> = {};
  for (const field of fields) {
    const fieldValue = value[field];
    if (
      fieldValue === null ||
      typeof fieldValue === 'string' ||
      typeof fieldValue === 'number' ||
      typeof fieldValue === 'boolean'
    ) {
      projected[field] = fieldValue;
    }
  }
  return projected;
}

function projectArray(value: unknown, project: (entry: unknown) => Record<string, unknown>) {
  if (!Array.isArray(value)) return undefined;
  return value.map(project).filter(entry => Object.keys(entry).length > 0);
}

function addProjectedObject(
  target: Record<string, unknown>,
  field: string,
  value: Record<string, unknown> | undefined
) {
  if (value && Object.keys(value).length) target[field] = value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export type WorkflowCatalogItem = {
  id: string;
  name: string;
  draftVersion: number;
  publishedVersion: number;
  scope: { origins: string[]; references: number };
  recentRun: {
    id: string;
    status: string;
    createdAt: number;
    finishedAt: number | null;
    checkOutcome: 'PASSED' | 'FAILED' | 'INCOMPLETE' | 'NOT_RECORDED' | 'UNAVAILABLE';
  } | null;
  schedule: { enabled: boolean; intervalMs: number; nextFireAt: number | null } | null;
};
