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
import { layoutAuthoringGraph } from './authoring-layout';
import type { TFunction } from 'i18next';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { workflowDraftSignature } from './workflow-draft-signature';

import type { BrowserOperation } from './browser-actions';
import { assertionMode } from './browser-assertion';

type AuthoringValue = string | number | BrowserOperation[];
export type AuthoringNode = {
  id: string;
  type: string;
  fields: Record<string, string | { kind: string; firstIdenticalIndex: number }[]>;
};
export type AuthoringProposal = {
  name: string;
  credentialSelections?: { nodeTarget: string; name: string; selectionAction: 'select' | 'clear' | 'clarify' }[];
  changes: { nodeId: string; field: string; value: AuthoringValue | number[] }[];
  additions: { id: string; afterNodeId: string; type: string; fields: Record<string, AuthoringValue> }[];
};
export type AuthoringInputs = { instruction: string; model: string; vision: string; scope: string };
export type AuthoringDraft = { name: string; canvas: WorkflowJSON };
export type AuthoringTransaction = { before: AuthoringDraft; after: AuthoringDraft };
const clone = <T>(value: T): T => structuredClone(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const data = (node?: WorkflowJSON['nodes'][number]) => (node?.data ?? {}) as Record<string, unknown>;

/** Never serializes editor helpers, input values, variable stores, credentials or arbitrary node configuration. */
export function authoringNodes(canvas: WorkflowJSON): AuthoringNode[] {
  if (canvas.nodes.some(node => node.type === 'login')) throw new Error('LEGACY_WORKFLOW_REBUILD_REQUIRED');
  return canvas.nodes.map(node => {
    const { assertionMode: configuredMode, operations, prompt } = data(node);
    const fields: AuthoringNode['fields'] = {};
    if (node.type === 'naturalCheck') {
      const mode = assertionMode(configuredMode);
      if (!mode) throw new Error('inspection.authoring.invalid');
      if (mode !== 'assert') {
        fields.assertionMode = mode;
      } else if (typeof prompt === 'string') {
        fields.prompt = prompt;
      }
    }
    if (node.type === 'stepGroup' && Array.isArray(operations)) {
      const signatures = operations.map(operation => JSON.stringify(operation));
      fields.operations = operations.map((operation: BrowserOperation, index) => ({
        kind: operation.kind,
        firstIdenticalIndex: signatures.indexOf(signatures[index]!)
      }));
    }
    return { id: node.id, type: String(node.type), fields };
  });
}

export function applyAuthoringProposal(
  current: AuthoringDraft,
  base: AuthoringDraft,
  proposal: AuthoringProposal,
  visionProfile: string
): AuthoringTransaction {
  assertAuthoringCredentialTarget(current, base, proposal);
  const after = clone(current);
  if (proposal.name) {
    if (current.name !== base.name) throw new Error('inspection.authoring.conflict');
    after.name = proposal.name;
  }
  applyFields(after, base, proposal);
  const tails = new Map<string, string>();
  for (const addition of proposal.additions) {
    const anchor = tails.get(addition.afterNodeId) ?? addition.afterNodeId;
    const originalEdges = base.canvas.edges.filter(edge => edge.sourceNodeID === addition.afterNodeId);
    if (
      !tails.has(addition.afterNodeId) &&
      workflowDraftSignature('', { nodes: [], edges: originalEdges }) !==
        workflowDraftSignature('', {
          nodes: [],
          edges: current.canvas.edges.filter(edge => edge.sourceNodeID === addition.afterNodeId)
        })
    )
      throw new Error('inspection.authoring.conflict');
    insertNode(after.canvas, anchor, addition, visionProfile);
    tails.set(addition.afterNodeId, addition.id);
  }
  if (proposal.additions.length) layoutAuthoringGraph(after.canvas);
  return { before: clone(current), after };
}

function applyFields(after: AuthoringDraft, base: AuthoringDraft, proposal: AuthoringProposal) {
  for (const change of proposal.changes) {
    const node = after.canvas.nodes.find(item => item.id === change.nodeId);
    const original = base.canvas.nodes.find(item => item.id === change.nodeId);
    if (
      !node ||
      !original ||
      node.type !== original.type ||
      !same(data(node)[change.field], data(original)[change.field])
    )
      throw new Error('inspection.authoring.conflict');
    if (change.field === 'prompt') assertEditablePrompt(original, node);
    if (change.field === 'operations') {
      if (node.type !== 'stepGroup') throw new Error('inspection.authoring.invalid');
      node.data = { ...data(node), operations: retainedOperations(data(node).operations, change.value) };
      continue;
    }
    node.data = { ...data(node), [change.field]: clone(change.value) };
    if (change.field === 'title') node.data = { ...data(node), titleSource: 'custom', titleKey: '' };
  }
}

function assertEditablePrompt(original: WorkflowJSON['nodes'][number], current: WorkflowJSON['nodes'][number]) {
  const mode = assertionMode(data(original).assertionMode);
  if (mode !== assertionMode(data(current).assertionMode)) throw new Error('inspection.authoring.conflict');
  if (current.type !== 'naturalCheck' || mode !== 'assert') throw new Error('inspection.authoring.invalid');
}

function retainedOperations(original: unknown, indexes: unknown): BrowserOperation[] {
  if (
    !Array.isArray(original) ||
    !Array.isArray(indexes) ||
    !indexes.length ||
    indexes.length >= original.length ||
    indexes.some(
      (index, i) =>
        !Number.isInteger(index) || index < 0 || index >= original.length || (i > 0 && index <= indexes[i - 1])
    )
  )
    throw new Error('inspection.authoring.invalid');
  return (indexes as number[]).map(index => (original as BrowserOperation[])[index]!);
}

function insertNode(
  canvas: WorkflowJSON,
  anchor: string,
  addition: AuthoringProposal['additions'][number],
  model: string
) {
  const node = canvas.nodes.find(item => item.id === anchor);
  const outgoing = canvas.edges.filter(edge => edge.sourceNodeID === anchor);
  if (!node || outgoing.length !== 1 || canvas.nodes.some(item => item.id === addition.id))
    throw new Error('inspection.authoring.insertConflict');
  const edge = outgoing[0]!;
  const position = node.meta?.position ?? { x: 0, y: 0 };
  canvas.nodes.push({
    id: addition.id,
    type: addition.type,
    data: {
      title: '',
      titleKey: `inspection.node.${addition.type}`,
      timeoutMs: 30000,
      ...addition.fields,
      ...(addition.fields.title ? { titleKey: '', titleSource: 'custom' } : {}),
      ...(['naturalCheck', 'signIn'].includes(addition.type) && model ? { modelProfile: model } : {})
    },
    meta: { position: { x: position.x + 380, y: position.y + 120 } }
  });
  edge.sourceNodeID = addition.id;
  edge.sourcePortID = 'next';
  canvas.edges.push({ sourceNodeID: anchor, sourcePortID: 'next', targetNodeID: addition.id, targetPortID: 'in' });
}

export function undoAuthoring(current: AuthoringDraft, transaction: AuthoringTransaction): AuthoringDraft {
  if (
    workflowDraftSignature(current.name, current.canvas) !==
    workflowDraftSignature(transaction.after.name, transaction.after.canvas)
  )
    throw new Error('inspection.authoring.undoConflict');
  return clone(transaction.before);
}

export function authoringDiff(base: AuthoringDraft, proposal: AuthoringProposal) {
  const rows = [
    ...(proposal.credentialSelections ?? []).map(selection => ({
      nodeId: selection.nodeTarget,
      field: selection.selectionAction === 'clear' ? 'credentialClear' : 'credentialSelection',
      before: '',
      after: selection.selectionAction === 'select' ? selection.name : ''
    })),
    ...(proposal.name && proposal.name !== base.name
      ? [{ nodeId: '', field: 'name', before: base.name, after: proposal.name }]
      : []),
    ...proposal.changes.map(change => {
      const before = data(base.canvas.nodes.find(node => node.id === change.nodeId))[change.field];
      if (change.field === 'operations' && Array.isArray(before)) {
        const describe = (ops: BrowserOperation[]) => ops.map(op => `${op.kind}: ${op.target}`).join('\n');
        return {
          nodeId: change.nodeId,
          field: change.field,
          before: describe(before as BrowserOperation[]),
          after: describe(retainedOperations(before, change.value))
        };
      }
      return { nodeId: change.nodeId, field: change.field, before: before ?? '', after: change.value };
    }),
    ...proposal.additions.flatMap(node => [
      { nodeId: node.afterNodeId, field: 'insert', before: '', after: node.type },
      ...Object.entries(node.fields).map(([field, value]) => ({
        nodeId: node.afterNodeId,
        field,
        before: '',
        after: Array.isArray(value)
          ? value.map(operation => `${operation.kind}: ${operation.target}`).join('\n')
          : value
      }))
    ])
  ];
  return rows.map((row, index) => ({ ...row, key: String(index) }));
}

/** Bind only explicitly selected vision metadata to generated, previously unconfigured checks. */
export function withAuthoringVision(
  base: AuthoringDraft,
  proposal: AuthoringProposal,
  vision: string
): AuthoringProposal {
  const result = clone(proposal);
  if (!vision) return result;
  for (const node of base.canvas.nodes) {
    if (
      !data(node).modelProfile &&
      ((node.type === 'naturalCheck' &&
        proposal.changes.some(change => change.nodeId === node.id && change.field === 'prompt')) ||
        (node.type === 'signIn' &&
          proposal.credentialSelections?.some(
            selection => selection.nodeTarget === node.id && selection.selectionAction === 'select'
          )))
    ) {
      result.changes.push({ nodeId: node.id, field: 'modelProfile', value: vision });
    }
  }
  return result;
}

export function authoringNodeLabel(node: WorkflowJSON['nodes'][number] | undefined, t: TFunction) {
  if (!node) return t('inspection.task');
  const fields = data(node);
  if (typeof fields.title === 'string' && fields.title) return fields.title;
  return t(typeof fields.titleKey === 'string' && fields.titleKey ? fields.titleKey : `inspection.node.${node.type}`);
}

function assertAuthoringCredentialTarget(current: AuthoringDraft, base: AuthoringDraft, proposal: AuthoringProposal) {
  if (
    !proposal.credentialSelections?.length &&
    !proposal.additions.some(node => node.type === 'signIn' && node.fields.credentialRef)
  )
    return;
  const target = (draft: AuthoringDraft) =>
    (draft.canvas.nodes.find(node => node.type === 'openPage')?.data as Record<string, unknown> | undefined)?.targetUrl;
  if (target(current) !== target(base)) throw new Error('inspection.authoring.conflict');
}
