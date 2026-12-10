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
import type { BrowserOperation } from '../model/browser-actions';
import { groupRows, type MaterialWorkflow, type PlanGroup } from './workflow-materials';

type CanvasNode = WorkflowJSON['nodes'][number];
export function groupOperations(node: CanvasNode, groups: PlanGroup[]): BrowserOperation[] {
  const data = (node.data ?? {}) as Record<string, unknown>;
  if (!data.resolvedGroupRef && Array.isArray(data.operations)) return data.operations as BrowserOperation[];
  return groups.find(group => group.id === data.groupRef)?.operations ?? [];
}

export function precedingActionGroups(canvas: WorkflowJSON, id: string) {
  const chain: CanvasNode[] = [];
  const seen = new Set([id]);
  for (;;) {
    const incoming = canvas.edges.filter(edge => edge.targetNodeID === id);
    if (incoming.length !== 1) break;
    const previous = canvas.nodes.find(node => node.id === incoming[0]!.sourceNodeID);
    if (previous?.type !== 'stepGroup' || seen.has(previous.id)) break;
    chain.push(previous);
    id = previous.id;
    seen.add(id);
  }
  return chain.reverse();
}

export function isModelOperation(kind: string, locator: unknown) {
  return !locator && (kind === 'wait' || kind === 'tap' || kind === 'input');
}

export function hasPrecedingModelActions(canvas: WorkflowJSON, id: string) {
  const start = canvas.nodes.find(node => node.type === 'openPage')?.data as Record<string, unknown> | undefined;
  const groups =
    start && Array.isArray(start.editorGroups) ? groupRows(start) : ((canvas as MaterialWorkflow).reusableGroups ?? []);
  return precedingActionGroups(canvas, id).some(node =>
    groupOperations(node, groups).some(operation => operation && isModelOperation(operation.kind, operation.locator))
  );
}
