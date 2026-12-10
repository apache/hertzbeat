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
import { readGraphEditor } from './graph-definition';
describe('editor metadata boundary', () => {
  it('rejects execution-only graphs without inventing a canvas', () => {
    expect(() => readGraphEditor(JSON.stringify({ graph: { nodes: [], edges: [] } }))).toThrow(
      'EDITOR_WORKFLOW_UNAVAILABLE'
    );
  });
  it('rejects malformed metadata with a stable error', () => {
    expect(() => readGraphEditor('{')).toThrow('EDITOR_WORKFLOW_UNAVAILABLE');
    expect(() => readGraphEditor(JSON.stringify({ graph: { editorWorkflow: { nodes: null } } }))).toThrow(
      'EDITOR_WORKFLOW_UNAVAILABLE'
    );
  });
  it('retains the existing canvas and bindings', () => {
    const canvas = {
      nodes: [{ id: 'start', type: 'login', data: {} }],
      edges: [],
      reusableGroups: [],
      variables: { region: 'east' }
    };
    expect(readGraphEditor(JSON.stringify({ graph: { editorWorkflow: canvas } }))).toEqual(canvas);
  });
});
