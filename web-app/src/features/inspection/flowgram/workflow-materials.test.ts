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
import { createDefaultPlanWorkflow, normalizeEditableWorkflow } from './workflow';
import { serializeWorkflow, variableNameValid } from './workflow-materials';

describe('node-owned plan materials', () => {
  it('serializes variables and shared operations once, without editor fields or inline overrides', () => {
    const workflow = createDefaultPlanWorkflow();
    workflow.nodes[0]!.data = {
      editorVariables: [{ name: 'heading', text: 'Account overview' }],
      editorGroups: [
        { id: 'navigation', name: 'Navigation', operations: [{ kind: 'wait', target: '{{vars.heading}}' }] }
      ]
    };
    workflow.nodes[1]!.data = { groupRef: 'navigation', resolvedGroupRef: 'navigation', operations: [] };
    const saved = serializeWorkflow(workflow);
    expect(saved.variables).toEqual({ heading: 'Account overview' });
    expect(saved.reusableGroups).toHaveLength(1);
    expect(saved.nodes[0]!.data).toEqual({});
    expect(saved.nodes[1]!.data).toEqual({ groupRef: 'navigation' });
    expect(normalizeEditableWorkflow(saved).nodes[0]!.data).toMatchObject({
      editorVariables: [{ name: 'heading', text: 'Account overview' }]
    });
  });
  it('rejects duplicate names, credentials and expressions without including input in errors', () => {
    expect(variableNameValid('password')).toBe(false);
    expect(variableNameValid('token')).toBe(false);
    expect(variableNameValid('__proto__')).toBe(false);
    expect(variableNameValid('heading')).toBe(true);
    const workflow = createDefaultPlanWorkflow();
    workflow.nodes[0]!.data = {
      editorVariables: [
        { name: 'heading', text: 'a' },
        { name: 'heading', text: 'b' }
      ]
    };
    expect(() => serializeWorkflow(workflow)).toThrow('INVALID_PLAN_VARIABLES');
  });
  it('retains inline actions when detached and does not mutate the shared library', () => {
    const workflow = createDefaultPlanWorkflow();
    const group = { id: 'navigation', name: 'Navigation', operations: [{ kind: 'wait' as const, target: 'Shared' }] };
    workflow.nodes[0]!.data = { editorGroups: [group] };
    workflow.nodes[1]!.data = { groupRef: 'inline-actions', operations: [{ kind: 'tap', target: 'Local' }] };
    const saved = serializeWorkflow(workflow);
    expect(saved.nodes[1]!.data).toHaveProperty('operations.0.target', 'Local');
    expect(saved.reusableGroups[0]!.operations[0]!.target).toBe('Shared');
    expect(group.operations[0]!.target).toBe('Shared');
  });
});

it('preserves typed shared revisions across serialization and hydration', () => {
  const workflow = createDefaultPlanWorkflow();
  const ref = 'var:00000000-0000-4000-8000-000000000001@1';
  workflow.nodes[0]!.data = {
    editorVariables: [
      { name: 'count', text: '42', valueType: 'NUMBER', sharedRef: ref },
      { name: 'enabled', text: 'true', valueType: 'BOOLEAN' }
    ]
  };
  const saved = serializeWorkflow(workflow);
  expect(saved.variables).toEqual({ count: 42, enabled: true });
  expect(saved.sharedVariables).toEqual({ count: ref });
  expect(normalizeEditableWorkflow(saved).nodes[0]!.data).toMatchObject({
    editorVariables: [
      { name: 'count', text: '42', valueType: 'NUMBER', sharedRef: ref },
      { name: 'enabled', text: 'true', valueType: 'BOOLEAN' }
    ]
  });
});
