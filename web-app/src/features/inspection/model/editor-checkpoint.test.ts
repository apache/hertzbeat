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
import { checkpointReturnPath, readCheckpoint } from './editor-checkpoint';
it('restores an incomplete graph without compiling it', () => {
  const content = {
    name: '',
    canvas: { nodes: [{ id: 'a', type: 'login', data: { credentialRef: '' } }], edges: [] },
    nodeId: 'a'
  };
  expect(
    readCheckpoint({
      id: 'id',
      revision: 1,
      editorSessionId: 'session',
      workflowId: null,
      baseDraftVersion: 0,
      editorJson: JSON.stringify(content),
      updatedAt: 1
    })
  ).toEqual({
    ...content,
    canvas: {
      ...content.canvas,
      nodes: [{ ...content.canvas.nodes[0], data: { credentialRef: '', runTimeoutMs: 30000 } }]
    }
  });
});
it('materializes a restored legacy total without rewriting its checkpoint snapshot', () => {
  const checkpoint = {
    id: 'id',
    revision: 1,
    editorSessionId: 'session',
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({
      name: 'Synthetic',
      canvas: { nodes: [{ id: 'open', type: 'openPage', data: { timeoutMs: 90000 } }], edges: [] },
      nodeId: 'open'
    })
  };
  const original = checkpoint.editorJson;
  const restored = readCheckpoint(checkpoint);
  expect(restored.canvas.nodes[0]!.data?.runTimeoutMs).toBe(90000);
  restored.canvas.nodes[0]!.data!.timeoutMs = 10000;
  expect(restored.canvas.nodes[0]!.data?.runTimeoutMs).toBe(90000);
  expect(checkpoint.editorJson).toBe(original);
  expect(readCheckpoint(checkpoint, { migrateBudget: false }).canvas.nodes[0]!.data).toEqual({ timeoutMs: 90000 });
});
it('limits the resource return destination to an editor checkpoint', () => {
  const path = '/inspections/new?checkpoint=00000000-0000-4000-8000-000000000001';
  expect(checkpointReturnPath(path)).toBe(path);
  expect(checkpointReturnPath('//external.test')).toBeUndefined();
  expect(checkpointReturnPath('/models?password=synthetic')).toBeUndefined();
});
