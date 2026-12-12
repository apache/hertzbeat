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
import { describe, expect, it } from 'vitest';
import { serializeWorkflow } from './workflow-materials';
import { createDefaultPlanWorkflow, normalizeEditableWorkflow, mergeWorkflow } from './workflow';

describe('inspection editor definitions', () => {
  it('starts without fixture targets, credentials, or synthetic report settings', () => {
    const workflow = createDefaultPlanWorkflow();
    expect(workflow.nodes.find(node => node.type === 'openPage')?.data).toMatchObject({ targetUrl: '' });
    expect(workflow.nodes.find(node => node.type === 'openPage')?.data).not.toHaveProperty('credentialRef');
    expect(workflow.nodes.find(node => node.type === 'naturalCheck')?.data).toMatchObject({ prompt: '' });
    expect(workflow.nodes.find(node => node.type === 'report')?.data).not.toHaveProperty('screenshotKind');
  });
  it('loads inline operation graphs without requiring the obsolete reusableGroups field', () => {
    const { nodes, edges } = createDefaultPlanWorkflow();
    nodes[1]!.type = 'stepGroup';
    nodes[1]!.data = { operations: [{ kind: 'wait', target: '' }] };
    expect(() => normalizeEditableWorkflow({ nodes, edges })).not.toThrow();
    const normalized = normalizeEditableWorkflow({ nodes, edges });
    expect(normalized.nodes.find(node => node.type === 'stepGroup')?.data).toMatchObject({
      operations: [{ kind: 'wait', target: '' }]
    });
  });
  it('preserves public variables and a shared group reference across canvas serialization', () => {
    const workflow = createDefaultPlanWorkflow();
    workflow.variables = { heading: 'Account overview' };
    workflow.reusableGroups = [
      { id: 'shared-navigation', name: 'Navigation', operations: [{ kind: 'wait', target: '{{vars.heading}}' }] }
    ];
    const group = workflow.nodes[1]!;
    group.type = 'stepGroup';
    group.data = { groupRef: 'shared-navigation' };
    const editable = normalizeEditableWorkflow(workflow);
    const saved = serializeWorkflow(mergeWorkflow({ nodes: editable.nodes, edges: editable.edges }, editable));
    expect(saved).toHaveProperty('variables.heading', 'Account overview');
    expect(saved.nodes.find(node => node.type === 'stepGroup')?.data).toEqual({ groupRef: 'shared-navigation' });
  });
});

it('retains authored options omitted by the live renderer when switching back to steps', () => {
  const graph = createDefaultPlanWorkflow();
  const current = { ...graph, authoredOption: { enabled: true } };
  const first = current.nodes[0]!;
  Object.assign(first, { extension: 'preserved' });
  Object.assign(current.edges[0]!, { extension: 'edge' });
  const live = {
    nodes: [
      { id: first.id, type: first.type, data: { title: 'New title' }, meta: { position: { x: 99, y: 42 } } },
      current.nodes[1]!
    ],
    edges: [{ sourceNodeID: first.id, targetNodeID: current.nodes[1]!.id, sourcePortID: 'next', targetPortID: 'in' }]
  };
  const merged = mergeWorkflow(live, current);
  expect(merged.nodes).toHaveLength(2);
  expect(merged.edges).toHaveLength(1);
  expect(merged).toMatchObject({ authoredOption: { enabled: true }, edges: [{ extension: 'edge' }] });
  expect(merged.nodes[0]).toMatchObject({
    extension: 'preserved',
    data: { ...first.data, title: 'New title' },
    meta: { ...first.meta, position: { x: 99, y: 42 } }
  });
});
