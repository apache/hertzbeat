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
import type { WorkflowRun } from './workflow-contract';
import type { TrajectoryEntry } from './workflow-trajectory-contract';
import { nodeTitleKey } from './workflow-presentation';
import { frozenCanvas, type RunEvent } from './workflow-run-view';
/** Control steps use recorded Graphon events; no input, branch reason or duration is inferred. */
export function trajectoryEntries(
  run: WorkflowRun | undefined,
  actions: TrajectoryEntry[],
  events: RunEvent[]
): TrajectoryEntry[] {
  if (!run) return actions;
  const canvas = frozenCanvas(run);
  const root = events.find(event => event.type === 'GraphRunStartedEvent')?.containerId;
  const output = [...actions];
  const invocation = actions.find(entry => entry.executionScopeId === 'root');
  const seen = new Set<string>();
  const starts = events.filter(event => isRootStart(event, root));
  for (const event of starts) {
    const node = canvas?.nodes.find(
      node => (['login', 'start'].includes(String(node.type)) ? 'start' : node.id) === event.nodeId
    );
    if (
      !node ||
      seen.has(event.nodeRunId ?? '') ||
      actions.some(item => item.nodeId === event.nodeId && item.workflowRef === run.workflowRef)
    )
      continue;
    seen.add(event.nodeRunId ?? '');
    const data = node.data as Record<string, unknown>;
    output.push({
      ...controlEntry(run, event, events, controlTitle(data, node.id)),
      ...(invocation
        ? {
            invocationId: invocation.invocationId,
            parentInvocationId: invocation.parentInvocationId,
            executionScopeId: invocation.executionScopeId
          }
        : {}),
      titleKey: nodeTitleKey(node.id, String(node.type), data)
    });
  }
  return output.sort((a, b) => a.createdAt - b.createdAt);
}
function controlEntry(run: WorkflowRun, start: RunEvent, events: RunEvent[], title: string): TrajectoryEntry {
  const end = events.find(
    event =>
      event.sequence > start.sequence &&
      event.nodeRunId === start.nodeRunId &&
      /NodeRun(Succeeded|Failed|Exception)Event/.test(event.type)
  );
  let state = 'NOT_RECORDED';
  if (end) state = end.type === 'NodeRunSucceededEvent' ? 'COMPLETED' : 'FAILED';
  else if (run.status === 'RUNNING') state = 'RUNNING';
  return {
    nodeId: start.nodeId!,
    nodeRunId: start.nodeRunId ?? `event-${start.sequence}`,
    workflowRef: run.workflowRef,
    title,
    action: 'control',
    state,
    createdAt: start.createdAt,
    errorCode: '',
    ...(end ? { durationMs: end.createdAt - start.createdAt } : {})
  };
}

function isRootStart(event: RunEvent, root: string | null | undefined) {
  return event.type === 'NodeRunStartedEvent' && event.containerId === root && Boolean(event.nodeId);
}

function controlTitle(data: Record<string, unknown>, id: string) {
  return typeof data.title === 'string' ? data.title : id;
}
