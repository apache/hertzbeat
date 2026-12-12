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
import { expect, it } from 'vitest';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { compileGraphDefinition } from './graph-definition';
import { recordingHasDraftOnlySteps } from '../model/recording-replay-support';
import { parseRecordedSteps } from '../api/browser-workspace-api';
const operation = { kind: 'tap', target: 'Apply', locator: { kind: 'role', role: 'button', name: 'Apply' } };
function canvas(check = false): WorkflowJSON {
  const nodes = [
    { id: 'open', type: 'openPage', data: { targetUrl: 'https://synthetic.invalid/' } },
    { id: 'ready', type: 'pageReady', data: { readyText: 'Ready' } },
    { id: 'recorded', type: 'stepGroup', data: { operations: [operation] } },
    ...(check
      ? [{ id: 'check', type: 'naturalCheck', data: { prompt: 'Looks right', modelProfile: 'vision@1' } }]
      : []),
    { id: 'report', type: 'report', data: {} }
  ];
  return { nodes, edges: nodes.slice(1).map((node, i) => ({ sourceNodeID: nodes[i]!.id, targetNodeID: node.id })) };
}
it('executes recorded steps independently without model and passes outcome to report', () => {
  const graph = compileGraphDefinition(canvas()).graph;
  expect(graph.nodes.find(n => n.id === 'recorded')?.data).toMatchObject({
    action: 'browserCheck',
    parameters: { steps: [{ type: 'tap', target: 'Apply', locator: operation.locator }] }
  });
  expect(graph.nodes.find(n => n.id === 'recorded')?.data).not.toHaveProperty('modelProfile');
  expect(graph.nodes.find(n => n.id === 'recorded')?.data).not.toHaveProperty('capability');
  expect(graph.nodes.find(n => n.id === 'report')?.data.inputs).toEqual({ passed: ['recorded', 'passed'] });
  expect(graph.edges).toContainEqual({ source: 'ready', target: 'recorded' });
  expect(graph.edges).toContainEqual({ source: 'recorded', target: 'report' });
});
it('does not repeat recorded operations in a subsequent model assertion', () => {
  const graph = compileGraphDefinition(canvas(true)).graph;
  expect(graph.nodes.find(n => n.id === 'check')?.data).toMatchObject({
    capability: 'VISION',
    modelProfile: 'vision@1',
    parameters: { steps: [{ type: 'assert', target: 'Looks right' }] }
  });
  expect(graph.edges).toContainEqual({ source: 'recorded', target: 'check' });
});
it('closes and returns outcome for a terminal recorded group', () => {
  const value = canvas();
  value.nodes.pop();
  value.edges.pop();
  const graph = compileGraphDefinition(value).graph;
  expect(graph.edges).toContainEqual({ source: 'recorded', target: 'close-recorded' });
  expect(graph.nodes.find(n => n.id === 'end-recorded')?.data.outputs).toContainEqual({
    variable: 'passed',
    value_selector: ['recorded', 'passed']
  });
});
it('rejects orphaned or invalid semantic steps without falling back to AI', () => {
  const value = canvas();
  value.edges.shift();
  expect(() => compileGraphDefinition(value)).toThrow();
  const invalid = canvas();
  invalid.nodes[2]!.data = { operations: [{ ...operation, locator: { kind: 'css', name: '#secret' } }] };
  expect(() => compileGraphDefinition(invalid)).toThrow();
});
it('enforces per-node step budget for independent replay', () => {
  const value = canvas();
  value.nodes[2]!.data = { operations: Array.from({ length: 13 }, () => operation) };
  expect(() => compileGraphDefinition(value)).toThrow('BROWSER_STEP_LIMIT');
});

it('preserves an existing mixed AI and recorded chain in its explicit visual model node', () => {
  const value = canvas(true);
  value.nodes.push({ id: 'legacy', type: 'stepGroup', data: { operations: [{ kind: 'wait', target: 'Ready' }] } });
  value.edges = value.edges.filter(edge => edge.targetNodeID !== 'recorded');
  value.edges.push(
    { sourceNodeID: 'ready', targetNodeID: 'legacy' },
    { sourceNodeID: 'legacy', targetNodeID: 'recorded' }
  );
  const graph = compileGraphDefinition(value).graph;
  expect(graph.nodes.find(node => node.id === 'recorded')).toBeUndefined();
  expect(graph.nodes.find(node => node.id === 'check')?.data).toMatchObject({
    modelProfile: 'vision@1',
    parameters: {
      steps: [
        { type: 'wait', target: 'Ready' },
        { type: 'tap', target: 'Apply', locator: operation.locator },
        { type: 'assert', target: 'Looks right' }
      ]
    }
  });
});

it('propagates profile through independent and visual browser checks and rejects unknown profiles', () => {
  for (const check of [false, true]) {
    const value = canvas(check);
    value.nodes[0]!.data = { ...value.nodes[0]!.data, replayProfile: 'authorized-site-v1' };
    const nodes = compileGraphDefinition(value).graph.nodes.filter(node =>
      ['browserOpen', 'browserCheck'].includes(String(node.data.action))
    );
    for (const node of nodes) expect(node.data.parameters).toHaveProperty('replayProfile', 'authorized-site-v1');
    value.nodes[0]!.data = { ...value.nodes[0]!.data, replayProfile: 'unknown' };
    expect(() => compileGraphDefinition(value)).toThrow();
  }
});

it('preserves drag provenance in compilation and gates replay support independently', () => {
  const value = canvas();
  value.nodes[0]!.data = {
    targetUrl: 'https://www.selenium.dev/selenium/web/draggableLists.html',
    replayProfile: 'authorized-site-v1'
  };
  const drag = {
    kind: 'drag',
    target: 'leftitem-1',
    locator: { kind: 'id', name: 'leftitem-1' },
    dx: 0,
    dy: 120,
    sourceOrigin: 'https://www.selenium.dev'
  };
  value.nodes[2]!.data = { operations: [drag] };
  const compiled = compileGraphDefinition(value).graph.nodes.find(n => n.id === 'recorded')!;
  expect(compiled.data).toMatchObject({
    action: 'browserCheck',
    parameters: {
      replayProfile: 'authorized-site-v1',
      steps: [
        { type: 'drag', target: drag.target, locator: drag.locator, dx: 0, dy: 120, sourceOrigin: drag.sourceOrigin }
      ]
    }
  });
  expect(compiled.data).not.toHaveProperty('modelProfile');
  for (const invalid of [
    { ...drag, sourceOrigin: 'https://other.invalid' },
    { ...drag, locator: { ...drag.locator, frames: [{ kind: 'id', name: 'frame' }] } },
    {
      kind: 'dragdrop',
      target: drag.target,
      locator: drag.locator,
      destination: drag.locator,
      sourceOrigin: drag.sourceOrigin
    }
  ]) {
    value.nodes[2]!.data = { operations: [invalid] };
    const node = compileGraphDefinition(value).graph.nodes.find(n => n.id === 'recorded')!;
    const parameters = node.data.parameters as { steps: unknown };
    expect(
      recordingHasDraftOnlySteps(parseRecordedSteps(parameters.steps), true, drag.sourceOrigin, 'authorized-site-v1')
    ).toBe(true);
  }
  value.nodes[2]!.data = { operations: [drag] };
  value.nodes[0]!.data = { targetUrl: 'https://www.selenium.dev/selenium/web/draggableLists.html' };
  const strict = compileGraphDefinition(value).graph.nodes.find(n => n.id === 'recorded')!;
  const parameters = strict.data.parameters as { steps: unknown };
  expect(recordingHasDraftOnlySteps(parseRecordedSteps(parameters.steps), true, drag.sourceOrigin)).toBe(true);
});

it('keeps a source-tagged tap without a locator out of both import and model-backed execution', () => {
  const sourceOrigin = 'https://synthetic.invalid';
  const step = { type: 'tap' as const, target: 'Apply', sourceOrigin };
  expect(recordingHasDraftOnlySteps([step], true, sourceOrigin, 'authorized-site-v1')).toBe(true);
  const value = canvas(true);
  value.nodes[2]!.data = { operations: [{ kind: 'tap', target: step.target, sourceOrigin }] };
  expect(() => compileGraphDefinition(value)).toThrow('WORKSPACE_RECORDING_UNSUPPORTED');
});
