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
export const workflowIsActive = (status: string | undefined) => ['QUEUED', 'RUNNING'].includes(status ?? '');
export function receiptDetail(receipt: ActionReceipt): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(receipt.detailJson);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
export function receiptFiles(receipt: ActionReceipt): string[] {
  const detail = receiptDetail(receipt);
  const outputs = detail.outputs as Record<string, unknown> | undefined;
  return outputs
    ? [...new Set([...Object.values(outputs), detail.htmlArtifactRef, detail.jsonArtifactRef])].filter(
        (value): value is string => typeof value === 'string' && /^[a-f0-9-]{36}\.(png|json|eml|html)$/.test(value)
      )
    : [];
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
