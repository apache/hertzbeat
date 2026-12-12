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
import { migrateWorkflowExecutionBudget } from '../model/workflow-execution-options';
import { hydrateMaterials, type MaterialWorkflow } from './workflow-materials';

export type InspectionNodeKind =
  | 'login'
  | 'start'
  | 'openPage'
  | 'signIn'
  | 'pageReady'
  | 'stepGroup'
  | 'naturalCheck'
  | 'condition'
  | 'report'
  | 'childFlow'
  | 'forEach'
  | 'language'
  | 'readCheck'
  | 'save'
  | 'mail';
type EditableWorkflow = MaterialWorkflow;

const templateWorkflow: EditableWorkflow = {
  nodes: [
    {
      id: 'plan-login',
      type: 'openPage',
      data: { title: '', titleKey: 'inspection.node.openPage', targetUrl: '', timeoutMs: 30000, runTimeoutMs: 120000 },
      meta: {
        position: { x: 80, y: 210 },
        size: { width: 230, height: 92 },
        defaultPorts: [{ type: 'output', portID: 'next' }]
      }
    },
    {
      id: 'plan-group',
      type: 'pageReady',
      data: { title: '', titleKey: 'inspection.node.pageReady', readyText: '', timeoutMs: 30000 },
      meta: {
        position: { x: 520, y: 210 },
        size: { width: 250, height: 92 },
        defaultPorts: [
          { type: 'input', portID: 'in' },
          { type: 'output', portID: 'next' }
        ]
      }
    },
    {
      id: 'plan-check',
      type: 'naturalCheck',
      data: { title: '', titleKey: 'inspection.node.naturalCheck', prompt: '' },
      meta: {
        position: { x: 960, y: 210 },
        size: { width: 280, height: 112 },
        defaultPorts: [
          { type: 'input', portID: 'in' },
          { type: 'output', portID: 'next' }
        ]
      }
    },
    {
      id: 'plan-condition',
      type: 'condition',
      data: { title: '', titleKey: 'inspection.node.condition', expression: 'naturalCheck.passed === true' },
      meta: {
        position: { x: 1400, y: 210 },
        size: { width: 220, height: 96 },
        defaultPorts: [
          { type: 'input', portID: 'in' },
          { type: 'output', portID: 'pass' },
          { type: 'output', portID: 'fail' }
        ]
      }
    },
    {
      id: 'plan-report',
      type: 'report',
      data: { title: '', titleKey: 'inspection.node.passReport' },
      meta: {
        position: { x: 1840, y: 210 },
        size: { width: 240, height: 92 },
        defaultPorts: [{ type: 'input', portID: 'in' }]
      }
    },
    {
      id: 'plan-fail-report',
      type: 'report',
      data: { title: '', titleKey: 'inspection.node.failureReport' },
      meta: {
        position: { x: 1840, y: 420 },
        size: { width: 240, height: 92 },
        defaultPorts: [{ type: 'input', portID: 'in' }]
      }
    }
  ],
  edges: [
    { sourceNodeID: 'plan-login', sourcePortID: 'next', targetNodeID: 'plan-group', targetPortID: 'in' },
    { sourceNodeID: 'plan-group', sourcePortID: 'next', targetNodeID: 'plan-check', targetPortID: 'in' },
    { sourceNodeID: 'plan-check', sourcePortID: 'next', targetNodeID: 'plan-condition', targetPortID: 'in' },
    { sourceNodeID: 'plan-condition', sourcePortID: 'pass', targetNodeID: 'plan-report', targetPortID: 'in' },
    { sourceNodeID: 'plan-condition', sourcePortID: 'fail', targetNodeID: 'plan-fail-report', targetPortID: 'in' }
  ],
  reusableGroups: []
};

/** Empty authoring seed; it contains no targets, accounts, or demo operations. */
export function createDefaultPlanWorkflow(presentation: 'canvas' | 'linear' = 'canvas'): EditableWorkflow {
  const workflow = normalizeEditableWorkflow(templateWorkflow) as EditableWorkflow;
  if (presentation === 'linear') {
    const check = workflow.nodes.find(node => node.type === 'naturalCheck')!;
    Object.assign(check.data as Record<string, unknown>, { assertionMode: 'assertText', assertText: '' });
  }
  return workflow;
}

export function normalizeEditableWorkflow(workflow: WorkflowJSON, fallbackTargetUrl = ''): WorkflowJSON {
  const value = JSON.parse(JSON.stringify(workflow)) as EditableWorkflow;
  migrateWorkflowExecutionBudget(value);
  const start = value.nodes.find(node => ['login', 'openPage'].includes(String(node.type)));
  if (start?.data && typeof start.data === 'object') {
    const data = start.data as Record<string, unknown>;
    if (typeof data.targetUrl !== 'string') data.targetUrl = fallbackTargetUrl;
    if (typeof data.timeoutMs !== 'number') data.timeoutMs = 30000;
  }
  value.nodes.forEach(node => {
    if (node.type === 'report')
      node.meta = {
        ...node.meta,
        defaultPorts: [
          { type: 'input', portID: 'in' },
          { type: 'output', portID: 'next' }
        ]
      };
    if (node.type === 'condition') node.meta = { ...node.meta, defaultPorts: [], useDynamicPort: true };
    if (node.type !== 'stepGroup' || !node.data || typeof node.data !== 'object') return;
    const data = node.data as Record<string, unknown>;
    if (Array.isArray(data.operations)) return;
    const group = (value.reusableGroups ?? []).find(item => item.id === data.groupRef);
    if (group) {
      data.operations = group.operations;
      data.resolvedGroupRef = group.id;
    }
  });
  hydrateMaterials(value);
  return value;
}

function mergeEdges(live: WorkflowJSON['edges'], stored: WorkflowJSON['edges']) {
  const key = (edge: WorkflowJSON['edges'][number]) =>
    JSON.stringify([edge.sourceNodeID, edge.sourcePortID, edge.targetNodeID, edge.targetPortID]);
  const existing = new Map(stored.map(edge => [key(edge), edge]));
  return live.map(edge => ({ ...existing.get(key(edge)), ...edge }));
}

function mergeNodes(live: WorkflowJSON['nodes'], stored: WorkflowJSON['nodes']): WorkflowJSON['nodes'] {
  const existing = new Map(stored.map(node => [node.id, node]));
  return live.map(node => {
    const prior = existing.get(node.id);
    if (!prior || prior.type !== node.type) return node;
    // FlowGram serializes positions and form values. Keep authored options, but honor removed children and edges.
    const { blocks, edges, ...options } = prior;
    return {
      ...options,
      ...node,
      ...(prior.meta || node.meta ? { meta: { ...prior.meta, ...node.meta } } : {}),
      data: { ...(prior.data as Record<string, unknown>), ...(node.data as Record<string, unknown>) },
      ...(node.blocks ? { blocks: mergeNodes(node.blocks, blocks ?? []) } : {}),
      ...(node.edges ? { edges: mergeEdges(node.edges, edges ?? []) } : {})
    };
  });
}

export function mergeWorkflow(canvas: WorkflowJSON, current: WorkflowJSON): WorkflowJSON {
  return {
    ...current,
    ...canvas,
    variables: (current as EditableWorkflow).variables,
    sharedVariables: (current as EditableWorkflow).sharedVariables,
    nodes: mergeNodes(canvas.nodes, current.nodes),
    edges: mergeEdges(canvas.edges, current.edges),
    reusableGroups: (current as EditableWorkflow).reusableGroups ?? []
  } as WorkflowJSON;
}
