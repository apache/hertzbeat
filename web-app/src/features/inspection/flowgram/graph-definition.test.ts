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
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { createDefaultPlanWorkflow } from './workflow';
import { compileGraphDefinition } from './graph-definition';
import { applyAuthoringProposal } from '../model/authoring';

it('keeps generated phased readiness on the same URL and after the real browser open', () => {
  const canvas = createDefaultPlanWorkflow();
  canvas.nodes.find(node => node.type === 'openPage')!.data!.targetUrl = 'https://synthetic.invalid/';
  const base = { name: 'Synthetic phased flow', canvas };
  const { after } = applyAuthoringProposal(
    base,
    base,
    {
      name: '',
      changes: [],
      additions: [
        { id: 'generated-ready', afterNodeId: 'plan-group', type: 'pageReady', fields: { readyText: 'Loaded' } }
      ]
    },
    ''
  );
  const graph = compileGraphDefinition(after.canvas).graph;
  expect(graph.nodes.find(node => node.id === 'generated-ready')?.data).toMatchObject({
    action: 'browserReady',
    parameters: { url: 'https://synthetic.invalid/', readyText: 'Loaded' }
  });
  expect(graph.edges).toContainEqual({ source: 'plan-group', target: 'generated-ready' });
  expect(graph.edges).toContainEqual({ source: 'generated-ready', target: 'plan-check' });
});

describe('FlowGram to restricted Graphon definition', () => {
  it('rejects ambiguous disconnected action groups instead of silently dropping them', () => {
    const canvas = createDefaultPlanWorkflow();
    canvas.nodes.push({ id: 'orphan', type: 'stepGroup', data: { operations: [] } });
    expect(() => compileGraphDefinition(canvas)).toThrow('UNCONNECTED_BROWSER_ACTIONS');
  });
  it('binds public variables to the actual action input pool', () => {
    const canvas = createDefaultPlanWorkflow();
    canvas.nodes.find(node => node.type === 'openPage')!.data!.editorVariables = [
      { name: 'label', text: 'Synthetic service' }
    ];
    const definition = compileGraphDefinition(canvas);
    const action = definition.graph.nodes.find(node => node.data.action === 'browserCheck')!;
    expect(action.data.inputs).toEqual({ label: ['start', 'label'] });
    expect(definition.graph.defaultInputs).toMatchObject({ label: 'Synthetic service' });
  });

  it('round-trips an explicit frozen child reference and public input selectors', () => {
    const canvas = createDefaultPlanWorkflow();
    const check = canvas.nodes.find(node => node.type === 'naturalCheck')!;
    check.type = 'childFlow';
    check.data = { workflowRef: 'frozen-child@2', inputBindings: { heading: ['start', 'summary'] } };
    const first = compileGraphDefinition(canvas);
    const restored = compileGraphDefinition(JSON.parse(JSON.stringify(first.graph.editorWorkflow)) as WorkflowJSON);
    expect(restored.graph.nodes.find(node => node.id === check.id)?.data).toMatchObject({
      workflowRef: 'frozen-child@2',
      inputs: { heading: ['start', 'summary'], _passed: ['start', '_passed'] }
    });
  });
  it('requests bounded visual extraction explicitly and keeps old checks compatible', () => {
    const canvas = createDefaultPlanWorkflow();
    const check = canvas.nodes.find(node => node.type === 'naturalCheck')!;
    check.data = { prompt: 'Order is visible', extractionPrompt: 'Read the order number', modelProfile: 'vision@1' };
    const action = compileGraphDefinition(canvas).graph.nodes.find(node => node.data.action === 'browserCheck')!;
    expect(action.data.parameters).toMatchObject({
      steps: expect.arrayContaining([{ type: 'extract', target: 'Read the order number' }])
    });
    expect(action.data.outputSchema).toMatchObject({ required: expect.arrayContaining(['text']) });
    delete check.data.extractionPrompt;
    const original = compileGraphDefinition(canvas).graph.nodes.find(node => node.data.action === 'browserCheck')!;
    expect(original.data.outputSchema).toMatchObject({ required: ['passed', 'artifactRef', 'durationMs'] });
  });
  it('compiles an existing metric read without a model or arbitrary address', () => {
    const canvas: WorkflowJSON = {
      nodes: [
        { id: 'entry', type: 'start', data: {} },
        {
          id: 'metric',
          type: 'readCheck',
          data: {
            monitorId: '42',
            metrics: 'cpu',
            field: 'usage',
            operator: 'le',
            expected: '80',
            maxAgeMs: 60000
          }
        }
      ],
      edges: [{ sourceNodeID: 'entry', targetNodeID: 'metric' }]
    };
    const definition = compileGraphDefinition(canvas);
    const action = definition.graph.nodes.find(node => node.id === 'metric')!;
    expect(action.data.action).toBe('readCheck');
    expect(action.data.modelProfile).toBeUndefined();
    expect(action.data.parameters).toEqual(canvas.nodes[1]!.data);
    expect(definition.graph.nodes.find(node => node.id === 'end-metric')!.data.outputs).toContainEqual({
      variable: 'passed',
      value_selector: ['metric', 'passed']
    });
  });
  it('freezes a bounded runtime batch and places both report formats behind the artifact service', () => {
    const canvas: WorkflowJSON = {
      nodes: [
        { id: 'entry', type: 'start', data: { editorVariables: [{ name: 'targets', text: '["alpha","beta"]' }] } },
        {
          id: 'batch',
          type: 'forEach',
          data: { workflowRef: 'child@1', itemsVariable: 'targets', itemInput: 'target', concurrency: 2 }
        },
        { id: 'report', type: 'report', data: {} }
      ],
      edges: [
        { sourceNodeID: 'entry', targetNodeID: 'batch' },
        { sourceNodeID: 'batch', targetNodeID: 'report' }
      ]
    };
    const definition = compileGraphDefinition(canvas);
    expect(definition.graph.nodes.find(node => node.id === 'batch')?.data).toMatchObject({
      type: 'hb.foreach',
      concurrency: 2,
      itemsSelector: ['start', 'targets'],
      itemInput: 'target'
    });
    expect(definition.graph.nodes.find(node => node.id === 'report')?.data).toMatchObject({
      parameters: { format: 'html' },
      inputs: { batchResults: ['batch', 'results'] }
    });
    canvas.nodes[1]!.data!.concurrency = 5;
    expect(() => compileGraphDefinition(canvas)).toThrow('INVALID_BATCH_CONFIGURATION');
  });
});

it('keeps login explicit and preserves selected credential metadata on the login phase setup', () => {
  const canvas = createDefaultPlanWorkflow();
  const base = { name: 'Synthetic auth', canvas };
  const { after } = applyAuthoringProposal(
    base,
    base,
    {
      name: '',
      changes: [],
      additions: [{ id: 'auth', afterNodeId: 'plan-login', type: 'signIn', fields: { readyText: 'Workspace' } }]
    },
    'vision@1'
  );
  after.canvas.nodes.find(node => node.id === 'auth')!.data!.credentialRef = 'cred:synthetic@1';
  const graph = compileGraphDefinition(after.canvas).graph;
  expect(graph.nodes.filter(node => node.data.action === 'browserOpen')).toHaveLength(1);
  expect(graph.nodes.filter(node => node.data.action === 'browserLogin')).toHaveLength(1);
  expect(graph.edges).toContainEqual({ source: 'plan-login', target: 'auth' });
  expect(graph.edges).toContainEqual({ source: 'auth', target: 'plan-group' });
  expect(graph.nodes.find(node => node.id === 'auth')?.data.modelProfile).toBe('vision@1');
});

it('compiles real open/readiness/check actions with one private browser scope and keeps login optional', () => {
  const canvas = createDefaultPlanWorkflow();
  const compiled = compileGraphDefinition(canvas);
  expect(compiled.graph.nodes.find(node => node.id === 'start')?.data.type).toBe('start');
  expect(compiled.graph.nodes.find(node => node.id === 'plan-login')?.data.action).toBe('browserOpen');
  expect(compiled.graph.nodes.find(node => node.id === 'plan-group')?.data.action).toBe('browserReady');
  expect(compiled.graph.nodes.find(node => node.id === 'plan-check')?.data.action).toBe('browserCheck');
  expect(compiled.graph.nodes.some(node => node.data.action === 'browserLogin')).toBe(false);
  expect(compiled.graph.nodes.some(node => node.data.action === 'browserClose')).toBe(true);
});

const managed = 'cred:00000000-0000-4000-8000-000000000001@1';
const locators = { usernameLabel: 'Account', passwordLabel: 'Password', submitLabel: 'Sign in', readyText: 'Welcome' };
function loginGraph(data: Record<string, unknown>) {
  const canvas: WorkflowJSON = {
    nodes: [
      { id: 'open', type: 'openPage', data: { targetUrl: 'https://site.invalid' } },
      { id: 'login', type: 'signIn', data },
      { id: 'ready', type: 'pageReady', data: { readyText: 'Welcome' } }
    ],
    edges: [
      { sourceNodeID: 'open', targetNodeID: 'login' },
      { sourceNodeID: 'login', targetNodeID: 'ready' }
    ]
  };
  const { graph } = compileGraphDefinition(canvas);
  return {
    open: graph.nodes.find(n => n.id === 'open')!.data.parameters,
    login: graph.nodes.find(n => n.id === 'login')!.data
  };
}

it.each([
  { sessionRef: 'saved-session' },
  { sessionRef: 'saved-session', credentialRef: managed, loginMode: 'ai', ...locators, modelProfile: '  ' },
  { sessionRef: ' ', credentialRef: managed, loginMode: 'manual', ...locators },
  { credentialRef: managed, credentialBindingRef: 'fixture-binding', ...locators, modelProfile: null }
])('keeps model-free login references and locators on the open node only (%#)', data => {
  const { open, login } = loginGraph(data);
  expect(login.action).toBe('browserLogin');
  expect(login).not.toHaveProperty('capability');
  expect(login).not.toHaveProperty('modelProfile');
  expect(login.parameters).toEqual({ url: 'https://site.invalid', timeoutMs: 30000, steps: [] });
  if (data.sessionRef?.trim()) {
    expect(open).toMatchObject({
      sessionRef: data.sessionRef,
      credentialRef: 'credentialRef' in data ? data.credentialRef : ''
    });
    expect(open).not.toHaveProperty('login');
  } else {
    expect(open).toMatchObject({ credentialRef: managed, login: { mode: 'manual', ...locators } });
  }
});

it.each([
  { sessionRef: 'saved-session' },
  { credentialRef: managed, loginMode: 'manual', ...locators },
  { credentialRef: managed, loginMode: 'ai', readyText: 'Welcome' }
])('preserves an explicitly selected login profile (%#)', data => {
  expect(loginGraph({ ...data, modelProfile: 'vision@2' }).login).toMatchObject({
    capability: 'VISION',
    modelProfile: 'vision@2'
  });
});
