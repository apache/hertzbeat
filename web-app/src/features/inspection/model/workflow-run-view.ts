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
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import type { ActionReceipt, WorkflowRun } from './workflow-contract';
import { receiptDetail } from './workflow-contract';
import { projectActionGroups } from './workflow-action-groups';
import type { ReportEntry } from './workflow-report-contract';
import type { NodeExecution } from './workflow-run-view-contract';
export type { NodeExecution } from './workflow-run-view-contract';
export type RunEvent = {
  sequence: number;
  type: string;
  nodeId: string | null;
  nodeRunId: string | null;
  containerId: string | null;
  createdAt: number;
};
export function frozenCanvas(
  run: Pick<WorkflowRun, 'snapshotJson' | 'workflowRef'>,
  reference = run.workflowRef
): WorkflowJSON | undefined {
  try {
    const snapshot = JSON.parse(run.snapshotJson) as {
      definitions?: Record<string, { graph?: { editorWorkflow?: WorkflowJSON } }>;
    };
    const document = snapshot.definitions?.[reference]?.graph?.editorWorkflow;
    return document && Array.isArray(document.nodes) && Array.isArray(document.edges) ? document : undefined;
  } catch {
    return undefined;
  }
}
export function nodeExecutions(
  run: WorkflowRun,
  receipts: ActionReceipt[],
  events: RunEvent[],
  reference = run.workflowRef,
  checks: ReportEntry[] = [],
  invocationId?: string
) {
  const result = new Map<string, NodeExecution>();
  const canvas = frozenCanvas(run, reference);
  const scope = trustedEventScope(receipts, reference, run.workflowRef, invocationId);
  const scopedChecks = checks.filter(
    row => row.workflowRef === reference && (!invocationId || row.invocationId === invocationId)
  );
  for (const node of canvas?.nodes ?? []) {
    // Start is compiled to the reserved graph node.
    const id = ['login', 'start'].includes(String(node.type)) ? 'start' : node.id;
    const matching = receipts.filter(
      row =>
        row.nodeId === id &&
        (receiptDetail(row).workflowRef ?? run.workflowRef) === reference &&
        !(row.action === 'control' && receiptDetail(row).invocationId)
    );
    const last = invocationReceipt(matching, invocationId);
    const observation = eventObservation(events, id, scope);
    const state = last ? receiptState(last, node.type, scopedChecks) : observation.state;
    const durationMs = last?.finishedAt ? last.finishedAt - last.createdAt : observation.durationMs;
    result.set(node.id, {
      nodeId: node.id,
      state,
      ...(durationMs === undefined ? {} : { durationMs }),
      ...(last ? { receipt: last } : {})
    });
  }
  projectActionGroups(canvas, reference, scopedChecks, result);
  return result;
}
function invocationReceipt(rows: ActionReceipt[], invocationId?: string) {
  const scoped = invocationId ? rows.filter(row => receiptDetail(row).invocationId === invocationId) : rows;
  const invocations = new Set(scoped.map(row => receiptDetail(row).invocationId));
  return invocations.size <= 1 ? scoped.at(-1) : undefined;
}

function eventStatus(type: string) {
  return (
    (
      {
        NodeRunStartedEvent: 'RUNNING',
        NodeRunSucceededEvent: 'COMPLETED',
        NodeRunFailedEvent: 'FAILED',
        NodeRunExceptionEvent: 'FAILED'
      } as Record<string, string>
    )[type] ?? 'NOT_RECORDED'
  );
}

function trustedEventScope(receipts: ActionReceipt[], reference: string, rootReference: string, invocationId?: string) {
  const root = reference === rootReference;
  if (!invocationId) return root ? 'root' : undefined;
  const identities = receipts
    .map(receiptDetail)
    .filter(detail => detail.invocationId === invocationId && detail.workflowRef === reference);
  const scopes = new Set(identities.map(detail => detail.executionScopeId));
  const scope = scopes.size === 1 ? scopes.values().next().value : undefined;
  if (typeof scope !== 'string') return undefined;
  const valid = root ? scope === 'root' : scope.startsWith('child:');
  return valid ? scope : undefined;
}

function eventObservation(events: RunEvent[], id: string, scope: string | undefined) {
  if (!scope) return { state: 'NOT_RECORDED', durationMs: undefined };
  const observed = events.filter(event => event.nodeId === id && event.containerId === scope);
  const last = observed.at(-1);
  const state = last ? eventStatus(last.type) : 'NOT_RECORDED';
  const start = observed.find(event => event.type === 'NodeRunStartedEvent');
  const durationMs = start && last && state !== 'RUNNING' ? last.createdAt - start.createdAt : undefined;
  return { state, durationMs };
}

function receiptState(receipt: ActionReceipt, nodeType: string | number, checks: ReportEntry[]) {
  const detail = receiptDetail(receipt);
  const browser = detail.browser as Record<string, unknown> | undefined;
  if ([detail.errorCode, browser?.failureKind].includes('RUNTIME_CANCELLED')) return 'CANCELLED';
  if (receipt.state !== 'COMPLETED') return receipt.state;
  if (receipt.action === 'readCheck') return readCheckOutcome(receipt, detail, checks);
  const outputs = detail.outputs as Record<string, unknown> | undefined;
  if (['inspection', 'browserCheck'].includes(receipt.action)) {
    if (typeof outputs?.passed !== 'boolean') return 'INCOMPLETE';
    if (!outputs.passed) return 'FAILED';
    return nodeType === 'stepGroup' ? 'COMPLETED' : 'PASSED';
  }
  return receipt.state;
}

function readCheckOutcome(receipt: ActionReceipt, detail: Record<string, unknown>, checks: ReportEntry[]) {
  const outputs = detail.outputs as Record<string, unknown> | undefined;
  if (typeof outputs?.passed !== 'boolean') return 'INCOMPLETE';
  if (outputs.state !== (outputs.passed ? 'PASSED' : 'ASSERTION_FAILED')) return 'INCOMPLETE';
  const outcome = checks.find(
    row =>
      row.action === receipt.action &&
      row.nodeId === receipt.nodeId &&
      row.nodeRunId === receipt.nodeRunId &&
      row.invocationId === detail.invocationId &&
      row.state === receipt.state
  )?.outcome;
  const observed = outputs.passed ? 'PASSED' : 'FAILED';
  return outcome === undefined || outcome === observed ? observed : 'INCOMPLETE';
}
