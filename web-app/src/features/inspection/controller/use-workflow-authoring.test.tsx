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
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { AuthoringDraft } from '../model/authoring';
import { useWorkflowAuthoring } from './use-workflow-authoring';
import { proposeAuthoring } from '../api/authoring-api';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
vi.mock('@/features/credentials', async importOriginal => ({
  ...(await importOriginal<object>()),
  loadCredentials: vi.fn().mockResolvedValue({ items: [] })
}));
vi.mock('../api/authoring-api', () => ({ proposeAuthoring: vi.fn() }));
const draft = {
  name: 'Manual',
  canvas: createDefaultPlanWorkflow()
};
const proposal = {
  name: '',
  changes: [{ nodeId: 'plan-check', field: 'prompt', value: 'Table visible' }],
  additions: []
};
it('coalesces duplicate requests and discards a cancelled response without changing the draft', async () => {
  let resolve!: (value: typeof proposal) => void;
  vi.mocked(proposeAuthoring).mockImplementation(
    () =>
      new Promise(done => {
        resolve = done;
      })
  );
  const replace = vi.fn();
  const { result } = renderHook(() => useWorkflowAuthoring({ snapshot: () => draft, replace }));
  act(() => {
    result.current.show();
    result.current.setModel('language@1');
    result.current.setInstruction('Set readiness timeout to 30 seconds');
  });
  let task!: Promise<void>;
  act(() => {
    task = result.current.generate();
    void result.current.generate();
  });
  expect(proposeAuthoring).toHaveBeenCalledTimes(1);
  act(() => result.current.close());
  await act(async () => {
    resolve(proposal);
    await task;
  });
  expect(result.current.preview).toBeUndefined();
  expect(replace).not.toHaveBeenCalled();
});
it('requires explicit apply and preserves the draft when generation fails', async () => {
  vi.mocked(proposeAuthoring).mockResolvedValue(proposal);
  const replace = vi.fn();
  const { result } = renderHook(() => useWorkflowAuthoring({ snapshot: () => draft, replace }));
  act(() => {
    result.current.setModel('language@1');
    result.current.setInstruction('Set timeout');
  });
  await act(async () => {
    await result.current.generate();
  });
  expect(replace).not.toHaveBeenCalled();
  act(() => result.current.apply());
  expect(replace).toHaveBeenCalledWith(
    expect.objectContaining({
      canvas: expect.objectContaining({
        nodes: expect.arrayContaining([
          expect.objectContaining({ data: expect.objectContaining({ prompt: 'Table visible' }) })
        ])
      })
    })
  );
  replace.mockClear();
  vi.mocked(proposeAuthoring).mockRejectedValue(new Error('unavailable'));
  await act(async () => {
    await result.current.generate();
  });
  expect(result.current.preview).toBeUndefined();
  expect(result.current.error).toBe('inspection.authoring.failed');
  expect(replace).not.toHaveBeenCalled();
});

it('rejects a proposal that places login after readiness without replacing the draft', async () => {
  const current = { name: 'Synthetic', canvas: createDefaultPlanWorkflow() };
  vi.mocked(proposeAuthoring).mockResolvedValue({
    name: '',
    changes: [],
    additions: [
      { id: 'late-login', afterNodeId: 'plan-group', type: 'signIn', fields: {} },
      { id: 'late-ready', afterNodeId: 'plan-group', type: 'pageReady', fields: {} }
    ]
  });
  const replace = vi.fn();
  const { result } = renderHook(() => useWorkflowAuthoring({ snapshot: () => current, replace }));
  act(() => {
    result.current.setModel('language@1');
    result.current.setInstruction('Add sign in');
  });
  await act(async () => {
    await result.current.generate();
  });
  act(() => result.current.apply());
  expect(replace).not.toHaveBeenCalled();
  expect(result.current.error).toBe('inspection.authoring.invalid');
  expect(result.current.preview).toBeUndefined();
});

it('shows a safe timeout reason and leaves the draft unchanged', async () => {
  vi.mocked(proposeAuthoring).mockRejectedValue(new Error('AUTHORING_TIMEOUT'));
  const replace = vi.fn();
  const { result } = renderHook(() => useWorkflowAuthoring({ snapshot: () => draft, replace }));
  act(() => {
    result.current.setModel('language@1');
    result.current.setInstruction('Set timeout');
  });
  await act(async () => {
    await result.current.generate();
  });
  expect(result.current.error).toBe('inspection.authoring.timeout');
  expect(replace).not.toHaveBeenCalled();
});

it('asks for clarification without an applicable proposal or draft mutation', async () => {
  vi.mocked(proposeAuthoring).mockRejectedValue(new Error('INVALID_AUTHORING_PROPOSAL_EMPTY'));
  const replace = vi.fn();
  const { result } = renderHook(() => useWorkflowAuthoring({ snapshot: () => draft, replace }));
  act(() => {
    result.current.setModel('language@1');
    result.current.setInstruction('Choose a suitable threshold');
  });
  await act(async () => {
    await result.current.generate();
  });
  expect(result.current.error).toBe('inspection.authoring.clarify');
  expect(result.current.preview).toBeUndefined();
  act(() => result.current.apply());
  expect(replace).not.toHaveBeenCalled();
});

it('rejects whole-flow and credential edits before preview', async () => {
  const current = { name: 'Synthetic', canvas: createDefaultPlanWorkflow() };
  vi.mocked(proposeAuthoring).mockResolvedValue({
    name: '',
    changes: [
      { nodeId: 'plan-login', field: 'targetUrl', value: 'https://synthetic.invalid/auth/login' },
      { nodeId: 'plan-group', field: 'readyText', value: 'Data loaded' },
      { nodeId: 'plan-check', field: 'prompt', value: 'Pass when a red dot is present; otherwise fail.' }
    ],
    credentialSelections: [{ nodeTarget: 'signin', name: 'Operations', selectionAction: 'select' }],
    additions: [{ id: 'signin', type: 'signIn', afterNodeId: 'plan-login', fields: { readyText: 'Workspace' } }]
  });
  const replace = vi.fn();
  const { result } = renderHook(() => useWorkflowAuthoring({ snapshot: () => current, replace }));
  act(() => {
    result.current.setModel('language@1');
    result.current.setVision('vision@1');
    result.current.setInstruction('Sign in with [Operations] and pass if a red dot exists');
  });
  await act(async () => {
    await result.current.generate();
  });
  expect(result.current.error).toBe('inspection.authoring.invalid');
  expect(result.current.preview).toBeUndefined();
  expect(replace).not.toHaveBeenCalled();
});

it('rejects clearing the last readiness condition before preview', async () => {
  const current = structuredClone(draft);

  vi.mocked(proposeAuthoring).mockResolvedValue({
    name: '',
    additions: [],
    changes: [{ nodeId: 'ready', field: 'readyText', value: ' ' }]
  });
  const replace = vi.fn();
  const { result } = renderHook(() => useWorkflowAuthoring({ snapshot: () => current, replace }));
  act(() => {
    result.current.setModel('language@1');
    result.current.setInstruction('Remove readiness');
  });
  await act(async () => {
    await result.current.generate();
  });
  expect(result.current.preview).toBeUndefined();
  expect(replace).not.toHaveBeenCalled();
  expect(result.current.error).toBe('inspection.authoring.invalid');
});

it('previews recorded cleanup and a new assertion together, then applies and undoes both', async () => {
  const original = { name: 'Manual', canvas: createDefaultPlanWorkflow() };
  const edge = original.canvas.edges.find(item => item.targetNodeID === 'plan-check')!;
  const tap = {
    kind: 'tap',
    target: 'Next',
    locator: { kind: 'id', name: 'Next' },
    sourceOrigin: 'https://example.org'
  };
  original.canvas.nodes.push({ id: 'recorded', type: 'stepGroup', data: { operations: [tap, tap] } });
  original.canvas.edges.push({ sourceNodeID: edge.sourceNodeID, targetNodeID: 'recorded' });
  edge.sourceNodeID = 'recorded';
  vi.mocked(proposeAuthoring).mockResolvedValue({
    name: '',
    changes: [{ nodeId: 'recorded', field: 'operations', value: [0] }],
    additions: [
      { id: 'added', type: 'naturalCheck', afterNodeId: 'plan-check', fields: { prompt: 'Verify the status' } }
    ]
  });
  let current: AuthoringDraft = original;
  const { result } = renderHook(() =>
    useWorkflowAuthoring({
      snapshot: () => current,
      replace: draft => {
        current = draft;
      }
    })
  );
  act(() => {
    result.current.setModel('model');
    result.current.setInstruction('Remove the duplicate and verify the status');
  });
  await act(() => result.current.generate());
  expect(result.current.error).toBe('');
  expect(current).toBe(original);
  act(() => result.current.apply());
  expect(current.canvas.nodes.find(node => node.id === 'recorded')?.data?.operations).toEqual([tap]);
  expect(current.canvas.nodes.find(node => node.id === 'added')?.data?.prompt).toBe('Verify the status');
  act(() => result.current.undo());
  expect(current).toEqual(original);
});
