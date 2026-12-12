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
import { expect, it } from 'vitest';
import { compileGraphDefinition, readGraphEditor } from './graph-definition';
import { validateWorkflowExecution } from '../model/workflow-execution-validation';

const visual = { prompt: 'The order looks correct', modelProfile: 'vision@1', extractionPrompt: 'Read the order ID' };
function workflow(check: Record<string, unknown>, operations: Record<string, unknown>[] = []): WorkflowJSON {
  const nodes: WorkflowJSON['nodes'] = [
    { id: 'open', type: 'openPage', data: { targetUrl: 'https://example.invalid' } },
    { id: 'ready', type: 'pageReady', data: { readyText: 'Orders' } },
    ...(operations.length ? [{ id: 'actions', type: 'stepGroup', data: { operations } }] : []),
    { id: 'check', type: 'naturalCheck', data: check },
    { id: 'summary', type: 'language', data: { prompt: 'Summarize', modelProfile: 'language@1' } }
  ];
  return { nodes, edges: nodes.slice(1).map((node, i) => ({ sourceNodeID: nodes[i]!.id, targetNodeID: node.id })) };
}
const checkData = (canvas: WorkflowJSON) =>
  compileGraphDefinition(canvas).graph.nodes.find(n => n.id === 'check')!.data;
const stepsOf = (action: Record<string, unknown>) => (action.parameters as { steps: object[] }).steps;

it.each([
  ['assertText', 'Total: 42.00 (USD)'],
  ['assertElement', '[data-testid="order"] > .total'],
  ['assertRequest', '/api/orders/42']
])('compiles only the selected %s target and retains visual settings across reopening', (mode, target) => {
  const canvas = workflow({ ...visual, assertionMode: mode, [mode]: ' ' + target + ' ' });
  const definition = compileGraphDefinition(canvas);
  const action = definition.graph.nodes.find(n => n.id === 'check')!.data;
  expect(action.action).toBe('browserCheck');
  expect(stepsOf(action)).toStrictEqual([{ type: mode, target }]);
  expect(action).not.toHaveProperty('modelProfile');
  expect(action).not.toHaveProperty('capability');
  expect(action.outputSchema).not.toHaveProperty('properties.text');
  expect(definition.graph.nodes.find(n => n.id === 'summary')!.data.inputs).not.toHaveProperty('extractedText');
  const restored = readGraphEditor(JSON.stringify(definition));
  const check = restored.nodes.find(n => n.id === 'check')!;
  expect(check.data).toEqual(canvas.nodes.find(n => n.id === 'check')!.data);
  check.data!.assertionMode = 'assert';
  expect(compileGraphDefinition(restored).graph.nodes).toEqual(compileGraphDefinition(workflow(visual)).graph.nodes);
});

it('keeps old visual steps, output and downstream extraction bindings', () => {
  const graph = compileGraphDefinition(workflow(visual)).graph;
  expect(graph.nodes.find(n => n.id === 'check')!.data).toMatchObject({
    modelProfile: visual.modelProfile,
    capability: 'VISION',
    parameters: {
      steps: [
        { type: 'assert', target: visual.prompt },
        { type: 'extract', target: visual.extractionPrompt }
      ]
    },
    outputSchema: { properties: { text: { type: 'string' } } }
  });
  expect(graph.nodes.find(n => n.id === 'summary')!.data.inputs).toHaveProperty('extractedText', ['check', 'text']);
});

it.each([
  { data: { prompt: 'Check total', extractionPrompt: 'Read total' }, operations: [] },
  { data: { prompt: 'Check total' }, operations: [{ kind: 'tap', target: 'Show total' }] }
])('keeps incomplete visual drafts editable and requires a profile for execution (%#)', ({ data, operations }) => {
  const canvas = workflow(data, operations);
  expect(checkData(canvas)).toMatchObject({ capability: 'VISION', modelProfile: '' });
  expect(() => validateWorkflowExecution(canvas)).toThrow('MODEL_PROFILE_REQUIRED');
});

it.each(['', '   ', 'x'.repeat(501), 'two\nlines', '\rleading', 'after\t', 'a\u007fb', 'a\u2028b', 'a\u2029b', 123])(
  'rejects a missing, oversized or non-single-line target (%#)',
  target => {
    expect(() => checkData(workflow({ assertionMode: 'assertText', assertText: target }))).toThrow(
      'INVALID_ASSERTION_TARGET'
    );
  }
);
it.each(['api', '//host/path', 'https://host/path', '/api?q=1', '/api#x', '/api/with space', '/a\\b', '/a\u00a0b'])(
  'rejects request target %s',
  target => {
    expect(() => checkData(workflow({ assertionMode: 'assertRequest', assertRequest: target }))).toThrow(
      'INVALID_ASSERTION_PATH'
    );
  }
);
it.each([
  ['assertText', 'x'.repeat(500)],
  ['assertRequest', '/']
])('accepts the %s boundary', (mode, target) => {
  expect(stepsOf(checkData(workflow({ assertionMode: mode, [mode]: target })))).toStrictEqual([{ type: mode, target }]);
});
it.each(['future', '', null])(
  'rejects an unknown explicit mode (%#) without falling back to the visual prompt',
  mode => {
    expect(() => checkData(workflow({ ...visual, assertionMode: mode }))).toThrow('INVALID_ASSERTION_MODE');
  }
);
const deterministic = { assertionMode: 'assertText', assertText: 'Done' };
const request = { assertionMode: 'assertRequest', assertRequest: '/health' };
it.each(['100', '200', '302', '404', '599'])('requires the exact observed HTTP status %s when supplied', value => {
  expect(stepsOf(checkData(workflow({ ...request, assertRequestStatus: value })))).toStrictEqual([
    { type: 'assertRequest', target: '/health', value }
  ]);
});
it.each(['', undefined])('omits an unconfigured status for the 2xx default', value => {
  expect(stepsOf(checkData(workflow({ ...request, assertRequestStatus: value })))).toStrictEqual([
    { type: 'assertRequest', target: '/health' }
  ]);
});
it.each(['099', '600', '20', '0200', '2xx', '20.0', ' 200', '200\n', ' ', 200, null])(
  'rejects invalid status (%#)',
  value => {
    expect(() => checkData(workflow({ ...request, assertRequestStatus: value }))).toThrow('INVALID_ASSERTION_STATUS');
  }
);
it.each(['assert', 'assertText', 'assertElement'])('ignores the inactive request status in %s', mode => {
  const data = { ...visual, assertionMode: mode, [mode]: '#order', assertRequestStatus: 'bogus' };
  expect(stepsOf(checkData(workflow(data)))[0]).toStrictEqual({
    type: mode,
    target: mode === 'assert' ? visual.prompt : '#order'
  });
});
const tap = { kind: 'tap', target: 'Submit', locator: { kind: 'role', role: 'button', name: 'Submit' } };
it('keeps semantic replay independent and requires a model for folded legacy actions', () => {
  const replay = compileGraphDefinition(workflow({ ...deterministic, modelProfile: 'unused' }, [tap])).graph;
  expect(replay.nodes.find(n => n.id === 'actions')!.data).not.toHaveProperty('modelProfile');
  expect(replay.nodes.find(n => n.id === 'check')!.data).not.toHaveProperty('modelProfile');
  expect(replay.edges).toContainEqual({ source: 'actions', target: 'check' });
  const operations = [{ kind: 'wait', target: 'Order form' }, tap, { kind: 'input', target: 'Quantity', value: '2' }];
  expect(() => checkData(workflow({ ...deterministic, modelProfile: '  ' }, operations))).toThrow(
    'MODEL_PROFILE_REQUIRED'
  );
  const check = checkData(workflow({ ...deterministic, modelProfile: 'vision@1' }, operations));
  expect(check).toMatchObject({ capability: 'VISION', modelProfile: 'vision@1' });
  expect(stepsOf(check)).toStrictEqual([
    { type: 'wait', target: 'Order form' },
    { type: 'tap', target: tap.target, locator: tap.locator },
    { type: 'input', target: 'Quantity', value: '2' },
    { type: 'assertText', target: 'Done' }
  ]);
});
it.each([
  { kind: 'unrecognized', target: 'X' },
  { kind: 'select', target: 'X' },
  { kind: 'wait', type: 'tap', target: 'X' },
  { kind: 'assertText', target: 'hidden extra assertion' }
])('rejects an unsupported or ambiguous group step before execution (%#)', operation => {
  expect(() => checkData(workflow({ ...deterministic, modelProfile: 'vision@1' }, [operation]))).toThrow(
    'WORKSPACE_RECORDING_UNSUPPORTED'
  );
});
it('counts the active assertion and folded actions against the 12-step limit', () => {
  const actions = Array.from({ length: 11 }, () => ({ kind: 'tap', target: 'Next' }));
  expect(checkData(workflow({ ...visual, ...deterministic }, actions)).parameters).toMatchObject({
    steps: [...actions.map(() => ({ type: 'tap', target: 'Next' })), { type: 'assertText', target: 'Done' }]
  });
  expect(() => checkData(workflow({ ...visual, ...deterministic }, [...actions, tap]))).toThrow('BROWSER_STEP_LIMIT');
});
it('rejects an ambiguous merge that would discard a folded action', () => {
  const canvas = workflow({ ...deterministic, modelProfile: 'vision@1' }, [{ kind: 'wait', target: 'Order form' }]);
  canvas.edges.push({ sourceNodeID: 'ready', targetNodeID: 'check' });
  expect(() => checkData(canvas)).toThrow('UNCONNECTED_BROWSER_ACTIONS');
});
