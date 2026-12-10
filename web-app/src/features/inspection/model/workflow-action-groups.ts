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
import type { ReportEntry, ReportStep } from './workflow-report-contract';
import type { NodeExecution } from './workflow-run-view-contract';

type Group = WorkflowJSON['nodes'][number];
/** Project recorded check steps onto legacy groups that ran as part of the check. */
export function projectActionGroups(
  canvas: WorkflowJSON | undefined,
  reference: string,
  checks: ReportEntry[],
  results: Map<string, NodeExecution>
) {
  if (!canvas) return;
  for (const check of canvas.nodes.filter(node => node.type === 'naturalCheck')) {
    const receipt = results.get(check.id)?.receipt;
    const entry = checks.find(row => row.nodeRunId === receipt?.nodeRunId && row.workflowRef === reference);
    const foldedGroups = precedingGroups(canvas, check.id).filter(
      group => results.get(group.id)?.receipt?.nodeId !== group.id
    );
    let offset = 0;
    for (const group of foldedGroups) {
      const count = operationCount(canvas, group);
      const steps = entry?.steps?.filter(step => step.index >= offset && step.index < offset + count) ?? [];
      offset += count;
      if (!count || !steps.length || !receipt) continue;
      results.set(group.id, { nodeId: group.id, receipt, ...groupOutcome(steps, count) });
    }
  }
}
function precedingGroups(canvas: WorkflowJSON, id: string) {
  const groups: Group[] = [];
  const seen = new Set([id]);
  while (true) {
    const incoming = canvas.edges.filter(edge => edge.targetNodeID === id);
    if (incoming.length !== 1) break;
    const node = canvas.nodes.find(item => item.id === incoming[0]!.sourceNodeID);
    if (!node || node.type !== 'stepGroup' || seen.has(node.id)) break;
    seen.add(node.id);
    groups.unshift(node);
    id = node.id;
  }
  return groups;
}
function operationCount(canvas: WorkflowJSON, node: Group) {
  const data = node.data as Record<string, unknown>;
  const groups = (canvas as WorkflowJSON & { reusableGroups?: Array<{ id: string; operations: unknown[] }> })
    .reusableGroups;
  const operations = Array.isArray(data.operations)
    ? data.operations
    : groups?.find(group => group.id === data.groupRef)?.operations;
  return operations?.length ?? 0;
}

function groupOutcome(steps: ReportStep[], count: number) {
  let state = 'INCOMPLETE';
  if (steps.every(step => step.status === 'NOT_RECORDED')) state = 'NOT_RECORDED';
  else if (steps.some(step => step.status === 'FAILED')) state = 'FAILED';
  else if (steps.length === count && steps.every(step => ['PASSED', 'COMPLETED'].includes(step.status)))
    state = 'COMPLETED';
  const durationMs =
    steps.length === count && steps.every(step => Number.isFinite(step.durationMs))
      ? steps.reduce((sum, step) => sum + step.durationMs!, 0)
      : undefined;
  return { state, ...(durationMs === undefined ? {} : { durationMs }) };
}
