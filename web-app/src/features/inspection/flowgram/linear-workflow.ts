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
import { RECORDED_ACTION_TYPES, type BrowserOperation, type SemanticLocator } from '../model/browser-actions';

type Node = WorkflowJSON['nodes'][number];
type Edge = WorkflowJSON['edges'][number];
export type LinearStep =
  | { kind: 'node'; node: Node }
  | { kind: 'operation'; node: Node; index: number; operation: BrowserOperation }
  | { kind: 'reports'; node: Node; pass: Node; fail: Node };

export function linearNodeData(node: Node): Record<string, unknown> {
  return (node.data ?? {}) as Record<string, unknown>;
}

function usableLocator(locator?: SemanticLocator) {
  return (
    !locator ||
    (typeof locator.name === 'string' &&
      (locator.frames === undefined ||
        (Array.isArray(locator.frames) && locator.frames.every(frame => frame && typeof frame.name === 'string'))))
  );
}

const operationKinds = new Set<string>(['wait', ...RECORDED_ACTION_TYPES]);
function editableOperation(op: BrowserOperation) {
  return (
    op &&
    !Object.hasOwn(op, 'type') &&
    operationKinds.has(op.kind) &&
    typeof op.target === 'string' &&
    usableLocator(op.locator) &&
    (op.kind !== 'dragdrop' || (op.destination && usableLocator(op.destination)))
  );
}

function rowsForNode(node: Node): LinearStep[] | undefined {
  if (node.type !== 'stepGroup')
    return ['openPage', 'signIn', 'pageReady', 'naturalCheck', 'report'].includes(String(node.type))
      ? [{ kind: 'node', node }]
      : undefined;
  const { operations, groupRef, resolvedGroupRef } = linearNodeData(node);
  if (
    groupRef ||
    resolvedGroupRef ||
    !Array.isArray(operations) ||
    !operations.length ||
    !operations.every(editableOperation)
  )
    return;
  return (operations as BrowserOperation[]).map((operation, index) => ({ kind: 'operation', node, index, operation }));
}

function outgoingEdges(canvas: WorkflowJSON, nodes: Map<string, Node>, start: Node) {
  const incoming = new Set<string>();
  const outgoing = new Map<string, Edge[]>();
  for (const edge of canvas.edges) {
    if (
      !nodes.has(edge.sourceNodeID) ||
      !nodes.has(edge.targetNodeID) ||
      incoming.has(edge.targetNodeID) ||
      edge.targetNodeID === start.id ||
      (edge.targetPortID && edge.targetPortID !== 'in')
    )
      return;
    incoming.add(edge.targetNodeID);
    const exits = outgoing.get(edge.sourceNodeID) ?? [];
    exits.push(edge);
    outgoing.set(edge.sourceNodeID, exits);
  }
  return outgoing;
}

function reportTail(condition: Node, exits: Edge[], nodes: Map<string, Node>, outgoing: Map<string, Edge[]>) {
  const data = linearNodeData(condition);
  if (exits.length !== 2 || data.sourceNode || (data.expression && data.expression !== 'naturalCheck.passed === true'))
    return;
  const report = (port: string) => {
    const edge = exits.find(edge => edge.sourcePortID === port);
    const leaf = edge && nodes.get(edge.targetNodeID);
    return leaf?.type === 'report' && !outgoing.has(leaf.id) && !linearNodeData(leaf).sourceNode ? leaf : undefined;
  };
  const pass = report('pass');
  const fail = report('fail');
  if (pass && fail) return { kind: 'reports' as const, node: condition, pass, fail };
}

function singleOutput(exits: Edge[]) {
  const port = exits[0]?.sourcePortID;
  return exits.length <= 1 && (!port || port === 'next');
}

function projectChain(start: Node, nodes: Map<string, Node>, outgoing: Map<string, Edge[]>) {
  const steps: LinearStep[] = [];
  let count = 0;
  let node: Node | undefined = start;
  // Each target has at most one incoming edge and the start has none. A reachable node cannot repeat.
  while (node) {
    count++;
    const exits: Edge[] = outgoing.get(node.id) ?? [];
    if (node.type === 'condition') {
      const tail = reportTail(node, exits, nodes, outgoing);
      if (!tail || steps.at(-1)?.node.type !== 'naturalCheck') return;
      steps.push(tail);
      count += 2;
      break;
    }
    const rows = rowsForNode(node);
    if (!rows || !singleOutput(exits)) return;
    const next: Edge | undefined = exits[0];
    steps.push(...rows);
    node = next ? nodes.get(next.targetNodeID) : undefined;
  }
  return count === nodes.size ? steps : undefined;
}

/** Follow graph edges. Only a standard pair of terminal pass/fail reports shares one row. */
export function linearSteps(canvas: WorkflowJSON): LinearStep[] | undefined {
  const nodes = new Map(canvas.nodes.map(node => [node.id, node]));
  const starts = canvas.nodes.filter(node => node.type === 'openPage');
  if (
    starts.length !== 1 ||
    nodes.size !== canvas.nodes.length ||
    canvas.nodes.some(node => node.blocks?.length || node.edges?.length)
  )
    return;
  const start = starts[0]!;
  const outgoing = outgoingEdges(canvas, nodes, start);
  return outgoing && projectChain(start, nodes, outgoing);
}

export function patchLinearStep(canvas: WorkflowJSON, step: LinearStep, fields: Record<string, unknown>): WorkflowJSON {
  return {
    ...canvas,
    nodes: canvas.nodes.map(node => {
      if (node !== step.node) return node;
      const patch =
        step.kind === 'operation'
          ? {
              operations: (linearNodeData(node).operations as BrowserOperation[]).map((value, index) =>
                index === step.index ? { ...value, ...fields } : value
              )
            }
          : fields;
      return { ...node, data: { ...linearNodeData(node), ...patch } };
    })
  };
}
