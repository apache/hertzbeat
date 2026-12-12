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
import { workflowExecutionOptions } from './workflow-execution-options';
import { createDefaultPlanWorkflow, normalizeEditableWorkflow } from '../flowgram/workflow';
import { compileGraphDefinition, readGraphEditor } from '../flowgram/graph-definition';
it('keeps total and navigation budgets independent through serialization', () => {
  const canvas = createDefaultPlanWorkflow();
  canvas.nodes[0]!.data = { ...canvas.nodes[0]!.data, timeoutMs: 7000, runTimeoutMs: 90000 };
  const compiled = compileGraphDefinition(canvas);
  expect(compiled.graph.nodes.find(node => node.id === 'plan-login')?.data.parameters).toMatchObject({
    timeoutMs: 7000
  });
  expect(workflowExecutionOptions(readGraphEditor(JSON.stringify(compiled))).timeout).toBe(90000);
});
it.each([90000, 120000, '90000'])('materializes the former total %s before editing navigation', timeoutMs => {
  const legacy = { nodes: [{ id: 'open', type: 'openPage', data: { timeoutMs } }], edges: [] };
  const loaded = normalizeEditableWorkflow(legacy);
  expect(loaded.nodes[0]!.data?.runTimeoutMs).toBe(Number(timeoutMs));
  loaded.nodes[0]!.data!.timeoutMs = 7000;
  const reloaded = normalizeEditableWorkflow(JSON.parse(JSON.stringify(loaded)) as WorkflowJSON);
  expect(workflowExecutionOptions(reloaded).timeout).toBe(Number(timeoutMs));
  expect(legacy.nodes[0]!.data).not.toHaveProperty('runTimeoutMs');
});
it('keeps the explicit new default and explicit saved totals', () => {
  expect(workflowExecutionOptions(createDefaultPlanWorkflow()).timeout).toBe(120000);
  const loaded = normalizeEditableWorkflow({
    nodes: [{ id: 'open', type: 'openPage', data: { timeoutMs: 120000, runTimeoutMs: 90000 } }],
    edges: []
  });
  expect(workflowExecutionOptions(loaded).timeout).toBe(90000);
  expect(
    workflowExecutionOptions({ nodes: [{ id: 'start', type: 'start', data: { runTimeoutMs: 90000 } }], edges: [] })
      .timeout
  ).toBe(90000);
});
it('retains first login or openPage selection, including missing and multiple starts', () => {
  const nodes = [
    { id: 'ignored', type: 'start', data: { timeoutMs: 5000 } },
    { id: 'legacy', type: 'login', data: { timeoutMs: 90000 } },
    { id: 'open', type: 'openPage', data: { timeoutMs: 120000 } }
  ];
  expect(workflowExecutionOptions(normalizeEditableWorkflow({ nodes, edges: [] })).timeout).toBe(90000);
  expect(workflowExecutionOptions(normalizeEditableWorkflow({ nodes: nodes.slice(0, 1), edges: [] })).timeout).toBe(
    30000
  );
  expect(workflowExecutionOptions(normalizeEditableWorkflow({ nodes: [], edges: [] })).timeout).toBe(30000);
  expect(
    workflowExecutionOptions(
      normalizeEditableWorkflow({
        nodes: [nodes[2]!, { id: 'second', type: 'openPage', data: { timeoutMs: 90000 } }],
        edges: []
      })
    ).timeout
  ).toBe(120000);
});
it('rejects explicit invalid totals instead of replacing them with legacy defaults', () => {
  for (const runTimeoutMs of [0, -1, 1000.5, 3600001, '90000', NaN, null]) {
    expect(() =>
      workflowExecutionOptions({ nodes: [{ id: 'open', type: 'openPage', data: { runTimeoutMs } }], edges: [] })
    ).toThrow('INVALID_RUN_TIMEOUT');
  }
});
