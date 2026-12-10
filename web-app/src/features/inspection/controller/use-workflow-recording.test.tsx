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
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useWorkflowRecording } from './use-workflow-recording';
import type { AuthoringDraft } from '../model/authoring';
afterEach(cleanup);
const steps = [{ type: 'tap' as const, target: 'Increment' }];
function fixture() {
  let draft: AuthoringDraft = {
    name: 'Fixture',
    canvas: {
      nodes: [
        { id: 'open', type: 'openPage', data: { targetUrl: 'http://127.0.0.1:8080' } },
        { id: 'ready', type: 'pageReady', data: { readyText: 'Ready' } },
        { id: 'check', type: 'naturalCheck', data: { prompt: 'Count 1', modelProfile: 'fixture' } }
      ],
      edges: [
        { sourceNodeID: 'open', targetNodeID: 'ready' },
        { sourceNodeID: 'ready', targetNodeID: 'check' }
      ]
    }
  };
  const original = structuredClone(draft);
  const replace = vi.fn((value: AuthoringDraft) => {
    draft = value;
  });
  const blocked = vi.fn(() => false);
  const hook = renderHook(({ version }) => useWorkflowRecording({ snapshot: () => draft, replace, blocked, version }), {
    initialProps: { version: 3 }
  });
  return {
    ...hook,
    replace,
    blocked,
    original,
    current: () => draft,
    edit: () => {
      draft = { ...draft, name: 'Later edit' };
    }
  };
}
it('inserts atomically once and restores the exact draft through undo', () => {
  const { result, replace, current, original } = fixture();
  act(() => result.current.begin());
  expect(result.current.targets).toEqual([{ id: 'check', label: 'check' }]);
  act(() => result.current.insert(steps, 'check'));
  expect(current().canvas.nodes.filter(node => node.type === 'stepGroup')).toHaveLength(1);
  expect(() => result.current.insert(steps, 'check')).toThrow('inspection.authoring.conflict');
  act(() => result.current.undo());
  expect(current()).toEqual(original);
  expect(replace).toHaveBeenCalledTimes(2);
});
it.each(['version', 'content', 'pending'])('blocks import when the draft changes: %s', change => {
  const { result, rerender, replace, blocked, edit } = fixture();
  act(() => result.current.begin());
  if (change === 'version') rerender({ version: 4 });
  if (change === 'content') edit();
  if (change === 'pending') blocked.mockReturnValue(true);
  expect(() => result.current.insert(steps, 'check')).toThrow('inspection.authoring.conflict');
  expect(replace).not.toHaveBeenCalled();
});
it('does not undo over a later edit', () => {
  const { result, replace, edit } = fixture();
  act(() => result.current.begin());
  act(() => result.current.insert(steps, 'check'));
  edit();
  act(() => result.current.undo());
  expect(result.current.error).toBe('inspection.authoring.undoConflict');
  expect(replace).toHaveBeenCalledOnce();
});
