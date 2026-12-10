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
import { useCallback, useMemo, useRef, useState } from 'react';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { useWorkflowRun } from './use-workflow-queries';
import { useRunEvidence } from './use-workflow-report';
import { frozenCanvas, nodeExecutions, type NodeExecution } from '../model/workflow-run-view';
import { trajectoryEntries } from '../model/workflow-trajectory';
import { rootInvocation } from '../model/execution-contexts';
import type { WorkflowRun } from '../model/workflow-contract';
import type { TrajectoryEntry } from '../model/workflow-trajectory-contract';
type ViewState = {
  selected?: string | undefined;
  trajectory?: boolean;
  reportOpen?: boolean;
  reference?: string;
  invocationId?: string | undefined;
  reportReceiptId?: string | undefined;
};
export function useRuntimeView(runId: string, initialTrajectory = false) {
  const control = useWorkflowRun(runId);
  const { run, receipts, active } = control;
  const evidence = useRunEvidence(runId, active, run.data?.status ?? '');
  const { report, events } = evidence;
  const [ui, setUi] = useState<ViewState>({ trajectory: initialTrajectory });
  const update = useCallback((value: ViewState) => setUi(current => ({ ...current, ...value })), []);
  const snapshotRef = useRef<(() => WorkflowJSON) | undefined>(undefined);
  const snapshotJson = run.data?.snapshotJson;
  const workflowRef = run.data?.workflowRef;
  const invocationId =
    ui.invocationId ?? (ui.reference && ui.reference !== workflowRef ? undefined : rootInvocation(receipts.data ?? []));
  const canvas = useMemo(
    () => (snapshotJson && workflowRef ? frozenCanvas({ snapshotJson, workflowRef }, ui.reference) : undefined),
    [snapshotJson, workflowRef, ui.reference]
  );
  const nodes = useMemo(
    () =>
      run.data
        ? nodeExecutions(
            run.data,
            receipts.data ?? [],
            events.data ?? [],
            ui.reference,
            report.data?.checks,
            invocationId
          )
        : new Map<string, NodeExecution>(),
    [run.data, receipts.data, events.data, ui.reference, report.data, invocationId]
  );
  const entries = useMemo(
    () =>
      trajectoryEntries(
        run.data,
        [...(report.data?.checks ?? []), ...(report.data?.deliveries ?? [])],
        events.data ?? []
      ),
    [report.data, run.data, events.data]
  );
  const select = useRuntimeSelection(canvas, run.data, entries, nodes, invocationId, update);
  const execution = useMemo(() => ({ nodes, select }), [nodes, select]);
  return { ...control, ...evidence, ui, update, snapshotRef, canvas, entries, execution };
}
export type RuntimeView = ReturnType<typeof useRuntimeView>;

function useRuntimeSelection(
  canvas: WorkflowJSON | undefined,
  run: WorkflowRun | undefined,
  entries: TrajectoryEntry[],
  nodes: Map<string, NodeExecution>,
  invocationId: string | undefined,
  update: (value: ViewState) => void
) {
  return useCallback(
    (id: string) => {
      const child = childReference(canvas, id);
      if (typeof child === 'string' && run && frozenCanvas(run, child)) {
        update(childSelection(entries, child, id, invocationId));
        return;
      }
      const receipt = nodes.get(id)?.receipt;
      if (receipt?.action === 'report') update({ reportOpen: true, reportReceiptId: receipt.nodeRunId });
      else
        update({
          selected:
            receipt?.nodeRunId ??
            entries.find(
              entry =>
                entry.nodeId === compiledNodeId(canvas, id) && (!invocationId || entry.invocationId === invocationId)
            )?.nodeRunId,
          trajectory: true
        });
    },
    [nodes, update, canvas, run, entries, invocationId]
  );
}

function childReference(canvas: WorkflowJSON | undefined, id: string) {
  const node = canvas?.nodes.find(item => item.id === id && item.type === 'childFlow');
  const data = node?.data as Record<string, unknown> | undefined;
  return data?.workflowRef;
}
function compiledNodeId(canvas: WorkflowJSON | undefined, id: string) {
  return canvas?.nodes.find(node => node.id === id)?.type === 'login' ? 'start' : id;
}

function childSelection(entries: TrajectoryEntry[], reference: string, caller: string, parent?: string): ViewState {
  const children = entries.filter(
    entry => entry.action === 'control' && entry.nodeId === caller && entry.parentInvocationId === parent
  );
  if (children.length > 1 || (parent && children.length === 0)) return { trajectory: true };
  return { reference, invocationId: children[0]?.invocationId };
}
