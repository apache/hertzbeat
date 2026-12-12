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
const taps = (count: number) => Array.from({ length: count }, () => ({ kind: 'tap', target: 'Increment' }));
function canvas(groups: number[], extract = false): WorkflowJSON {
  const nodes: WorkflowJSON['nodes'] = [
    { id: 'open', type: 'openPage', data: { targetUrl: 'http://127.0.0.1:8080' } },
    { id: 'ready', type: 'pageReady', data: { readyText: 'Ready' } },
    ...groups.map((count, index) => ({ id: `group-${index}`, type: 'stepGroup', data: { operations: taps(count) } })),
    {
      id: 'check',
      type: 'naturalCheck',
      data: { modelProfile: 'fixture', prompt: 'Count 2', ...(extract ? { extractionPrompt: 'Count' } : {}) }
    }
  ];
  return {
    nodes,
    edges: nodes.slice(1).map((node, index) => ({ sourceNodeID: nodes[index]!.id, targetNodeID: node.id }))
  };
}
it.each([
  { groups: [11], extract: false },
  { groups: [10], extract: true },
  { groups: [5, 6], extract: false }
])('allows exactly12 compiled steps: %j', ({ groups, extract }) => {
  const graph = compileGraphDefinition(canvas(groups, extract)).graph;
  const check = graph.nodes.find(node => node.data.action === 'browserCheck')!;
  expect((check.data.parameters as { steps: unknown[] }).steps).toHaveLength(12);
});
it.each([
  { groups: [12], extract: false },
  { groups: [11], extract: true },
  { groups: [6, 6], extract: false }
])('rejects all chained operations plus assertion/extraction above12: %j', ({ groups, extract }) => {
  expect(() => compileGraphDefinition(canvas(groups, extract))).toThrow('BROWSER_STEP_LIMIT');
});
