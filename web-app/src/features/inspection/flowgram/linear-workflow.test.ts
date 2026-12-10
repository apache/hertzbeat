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
import { insertRecording } from '../model/browser-recording';
import { createDefaultPlanWorkflow } from './workflow';
import { linearSteps, patchLinearStep } from './linear-workflow';

function imported() {
  const canvas = createDefaultPlanWorkflow();
  canvas.nodes[0]!.data.targetUrl = 'https://example.test/';
  const draft = { name: 'Cart', canvas };
  return insertRecording(
    draft,
    draft,
    [
      {
        type: 'tap',
        target: 'Cart',
        locator: { kind: 'role', role: 'button', name: 'Cart', frames: [{ kind: 'id', name: 'shop' }] },
        sourceOrigin: 'https://example.test'
      }
    ],
    'plan-check',
    'captured',
    undefined,
    'authorized-site-v1'
  ).after.canvas;
}

it('projects the real recording import in edge order and edits only the selected operation', () => {
  const canvas = imported();
  canvas.nodes.reverse();
  const old = structuredClone(canvas);
  const steps = linearSteps(canvas)!;
  expect(steps.map(row => row.node.id)).toEqual([
    'plan-login',
    'plan-group',
    'captured',
    'plan-check',
    'plan-condition'
  ]);
  const updated = patchLinearStep(canvas, steps[2]!, { navigation: '/cart' });
  expect(canvas).toEqual(old);
  expect(updated.edges).toBe(canvas.edges);
  expect(updated.nodes.filter(node => node.id !== 'captured')).toEqual(
    old.nodes.filter(node => node.id !== 'captured')
  );
  const group = updated.nodes.find(node => node.id === 'captured')!;
  expect(group.data.operations).toEqual([
    { ...old.nodes.find(node => node.id === 'captured')!.data.operations[0], navigation: '/cart' }
  ]);
});

it('keeps legacy checks and combined readiness fields on edit and accepts a linear terminal check', () => {
  const canvas = createDefaultPlanWorkflow();
  canvas.nodes = canvas.nodes.slice(0, 3);
  canvas.edges = canvas.edges.slice(0, 2);
  Object.assign(canvas.nodes[1]!.data, { readySelector: '#content', readyRequestPath: '/api/items', custom: true });
  const rows = linearSteps(canvas)!;
  expect(rows.map(row => row.node.type)).toEqual(['openPage', 'pageReady', 'naturalCheck']);
  expect(patchLinearStep(canvas, rows[1]!, { readyText: 'Loaded' }).nodes[1]!.data).toMatchObject({
    readyText: 'Loaded',
    readySelector: '#content',
    readyRequestPath: '/api/items',
    custom: true
  });
  expect(canvas.nodes[2]!.data).not.toHaveProperty('assertionMode');
});

type Canvas = ReturnType<typeof imported>;
const unsupported: Record<string, (canvas: Canvas) => void> = {
  fork(canvas) {
    canvas.nodes.push({ id: 'fork', type: 'report' });
    canvas.edges.push({ sourceNodeID: 'plan-group', targetNodeID: 'fork' });
  },
  join(canvas) {
    canvas.edges.push({ sourceNodeID: 'plan-login', targetNodeID: 'plan-check' });
  },
  cycle(canvas) {
    canvas.edges.push({ sourceNodeID: 'plan-check', targetNodeID: 'plan-login' });
  },
  dangling(canvas) {
    canvas.edges.push({ sourceNodeID: 'missing', targetNodeID: 'plan-login' });
  },
  disconnected(canvas) {
    canvas.nodes.push({ id: 'spare', type: 'pageReady' });
  },
  duplicate(canvas) {
    canvas.nodes.push({ id: 'plan-group', type: 'pageReady' });
  },
  'branch ports'(canvas) {
    canvas.edges.find(edge => edge.sourcePortID === 'fail')!.sourcePortID = 'pass';
  },
  'custom condition'(canvas) {
    canvas.nodes.find(node => node.type === 'condition')!.data.sourceNode = 'plan-login';
  },
  'extended report'(canvas) {
    canvas.nodes.push({ id: 'mail', type: 'mail' });
    canvas.edges.push({ sourceNodeID: 'plan-report', targetNodeID: 'mail' });
  },
  'shared group'(canvas) {
    canvas.nodes.find(node => node.type === 'stepGroup')!.data.groupRef = 'shared-actions';
  },
  'unknown action'(canvas) {
    canvas.nodes.find(node => node.type === 'stepGroup')!.data.operations = [{ kind: 'unsupported', target: 'old' }];
  },
  'conflicting action types'(canvas) {
    canvas.nodes.find(node => node.type === 'stepGroup')!.data.operations = [
      { kind: 'wait', type: 'tap', target: 'Cart' }
    ];
  },
  subflow(canvas) {
    canvas.nodes[1]!.blocks = [{ id: 'nested', type: 'readCheck' }];
  },
  legacy(canvas) {
    canvas.nodes[0]!.type = 'login';
  }
};
it.each(Object.entries(unsupported))('offers the canvas for %s without modifying its document', (_, change) => {
  const canvas = imported();
  change(canvas);
  const before = structuredClone(canvas);
  expect(linearSteps(canvas)).toBeUndefined();
  expect(canvas).toEqual(before);
});
