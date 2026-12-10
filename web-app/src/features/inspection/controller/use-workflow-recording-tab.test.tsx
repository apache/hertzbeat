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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useWorkflowRecordingTab } from './use-workflow-recording-tab';
import { useWorkflowRecording } from './use-workflow-recording';
import type { RecordingDraft } from '../model/recording-workspace';
const api = vi.hoisted(() => ({
  save: vi.fn(),
  load: vi.fn(),
  acknowledge: vi.fn(),
  remember: vi.fn(),
  create:
    vi.fn<
      (sourceCheckpointId: string, sourceRevision: number, runId: string, requestId: string) => Promise<RecordingDraft>
    >()
}));
vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({ session: { username: 'fixture', workspaceId: 'local', roles: ['ADMIN'] } })
}));
vi.mock('../api/editor-checkpoint-api', () => ({ saveEditorCheckpoint: api.save, loadEditorCheckpoint: vi.fn() }));
vi.mock('../api/recording-workspace-api', () => ({
  loadRecording: api.load,
  acknowledgeRecording: api.acknowledge,
  createRecording: api.create
}));
vi.mock('./use-recording-return-source', () => ({
  useRecordingReturnSource: () => ({ candidate: selected, remember: api.remember })
}));
const base = {
  name: 'Fixture',
  canvas: {
    nodes: [
      { id: 'open', type: 'openPage', data: { targetUrl: 'http://127.0.0.1:8080' } },
      { id: 'ready', type: 'pageReady', data: { readyText: 'Ready' } },
      { id: 'check', type: 'naturalCheck', data: { prompt: 'Expected fixture', modelProfile: 'fixture' } }
    ],
    edges: [
      { sourceNodeID: 'open', targetNodeID: 'ready' },
      { sourceNodeID: 'ready', targetNodeID: 'check' }
    ]
  }
};
const candidate: RecordingDraft = {
  id: '11111111-1111-4111-8111-111111111111',
  revision: 4,
  workflowId: null,
  baseDraftVersion: 0,
  updatedAt: 1,
  content: {
    ...base,
    nodeId: '',
    recording: {
      sourceCheckpointId: '22222222-2222-4222-8222-222222222222',
      sourceRevision: 1,
      runId: '33333333-3333-4333-8333-333333333333',
      scope: 'root',
      phase: 'returned',
      steps: [{ type: 'tap', target: 'Apply' }],
      captureSteps: [],
      targetNodeId: 'check',
      returnId: '44444444-4444-4444-8444-444444444444'
    }
  }
};
let selected: RecordingDraft;
beforeEach(() => {
  selected = candidate;
  vi.clearAllMocks();
  api.create.mockReset();
  api.remember.mockReset().mockImplementation(id => {
    selected = { ...candidate, id };
  });
  api.load.mockResolvedValue(candidate);
  api.acknowledge.mockResolvedValue({
    ...candidate,
    content: { ...candidate.content, recording: { ...candidate.content.recording, phase: 'imported' } }
  });
  api.save.mockImplementation(input =>
    Promise.resolve({
      id: '55555555-5555-4555-8555-555555555555',
      revision: 1,
      editorSessionId: input.editorSessionId,
      workflowId: null,
      baseDraftVersion: 0,
      editorJson: JSON.stringify(input.content),
      updatedAt: 1
    })
  );
});
afterEach(cleanup);
function mount() {
  let current = structuredClone(base);
  const replace = vi.fn(value => {
    current = value;
  });
  const showWorkspace = vi.fn();
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    () => {
      const recording = useWorkflowRecording({ snapshot: () => current, replace, blocked: () => false, version: 0 });
      const tab = useWorkflowRecordingTab({
        workflowId: undefined,
        version: 0,
        content: () => ({ ...current, nodeId: '' }),
        snapshot: () => current,
        blocked: () => false,
        accept: recording.accept,
        showWorkspace,
        imported: vi.fn()
      });
      return { tab, recording };
    },
    { wrapper }
  );
  return {
    ...hook,
    replace,
    showWorkspace,
    current: () => current,
    edit: () => {
      current = { ...current, name: 'Later edit' };
    }
  };
}
it('rechecks the full source signature after asynchronous checkpointing and never applies over later edits', async () => {
  const { result, replace, edit } = mount();
  let finish!: (value: unknown) => void;
  api.save.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  let operation!: Promise<void>;
  await act(async () => {
    operation = result.current.tab.import();
    await Promise.resolve();
  });
  edit();
  await act(async () => {
    finish({});
    await operation;
  });
  expect(replace).not.toHaveBeenCalled();
  expect(api.acknowledge).not.toHaveBeenCalled();
  expect(result.current.tab.error).toBe('inspection.authoring.conflict');
});
it('imports once, retries only the receipt and supports exact guarded undo', async () => {
  const { result, replace, current } = mount();
  await act(() => result.current.tab.import());
  expect(replace).toHaveBeenCalledOnce();
  expect(current().canvas.nodes.filter(node => node.type === 'stepGroup')).toHaveLength(1);
  await act(() => result.current.tab.import());
  expect(replace).toHaveBeenCalledOnce();
  expect(api.save).toHaveBeenCalledOnce();
  act(() => result.current.recording.undo());
  expect(current()).toEqual(base);
});
it('reopens the existing recording in the current editor once for repeated clicks', async () => {
  const popup = vi.spyOn(window, 'open').mockReturnValue(null);
  const { result, showWorkspace } = mount();
  await act(async () => {
    await Promise.all([
      result.current.tab.open(candidate.content.recording.runId),
      result.current.tab.open(candidate.content.recording.runId)
    ]);
  });
  expect(popup).not.toHaveBeenCalled();
  expect(showWorkspace).toHaveBeenCalledExactlyOnceWith(`/inspections/recordings/${candidate.id}`);
  expect(api.save).not.toHaveBeenCalled();
  popup.mockRestore();
});
it('reopens the selected retained recording after another recording was created in this editor', () => {
  const { result, rerender } = mount();
  const recent = recordForRun('77777777-7777-4777-8777-777777777777', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  act(() => result.current.tab.adopt(recent));
  selected = candidate;
  rerender();
  expect(result.current.tab.candidate?.id).toBe(candidate.id);
  expect(result.current.tab.url).toBe(`/inspections/recordings/${candidate.id}`);
});
it('rejects a changed returned receipt before importing unreviewed steps', async () => {
  api.load.mockResolvedValueOnce({
    ...candidate,
    content: {
      ...candidate.content,
      recording: {
        ...candidate.content.recording,
        returnId: '66666666-6666-4666-8666-666666666666',
        steps: [{ type: 'tap', target: 'Unreviewed action' }]
      }
    }
  });
  const { result, replace } = mount();
  await act(() => result.current.tab.import());
  expect(replace).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
  expect(result.current.tab.error).toBe('inspection.authoring.conflict');
});
it('reconciles an uncertain creation for A before opening B with a fresh source and request identity', async () => {
  const runA = '77777777-7777-4777-8777-777777777777';
  const runB = '88888888-8888-4888-8888-888888888888';
  const recordA = recordForRun(runA, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  const recordB = recordForRun(runB, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  api.create
    .mockRejectedValueOnce(new Error('Failed to fetch'))
    .mockResolvedValueOnce(recordA)
    .mockResolvedValueOnce(recordB);
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const { result, replace, showWorkspace } = mount();
  await act(() => result.current.tab.open(runA));
  await act(() => result.current.tab.open(runB));
  expect(api.create.mock.calls.map(call => call[2])).toEqual([runA, runA, runB]);
  expect(api.create.mock.calls[0]).toEqual(api.create.mock.calls[1]);
  expect(api.create.mock.calls[2]?.[3]).not.toBe(api.create.mock.calls[0]?.[3]);
  expect(api.save).toHaveBeenCalledTimes(2);
  expect(api.remember).toHaveBeenCalledWith(recordA.id, runA);
  expect(open).not.toHaveBeenCalled();
  expect(showWorkspace).toHaveBeenCalledExactlyOnceWith(`/inspections/recordings/${recordB.id}`);
  expect(replace).not.toHaveBeenCalled();
  open.mockRestore();
});
it('keeps the original request when A remains uncertain and does not create B until reconciliation succeeds', async () => {
  const runA = '77777777-7777-4777-8777-777777777777';
  const runB = '88888888-8888-4888-8888-888888888888';
  api.create
    .mockRejectedValueOnce(new Error('Failed to fetch'))
    .mockRejectedValueOnce(new Error('Service unavailable'))
    .mockResolvedValueOnce(recordForRun(runA, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'))
    .mockResolvedValueOnce(recordForRun(runB, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'));
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const { result } = mount();
  await act(() => result.current.tab.open(runA));
  await act(() => result.current.tab.open(runB));
  expect(api.create.mock.calls.map(call => call[2])).toEqual([runA, runA]);
  expect(api.save).toHaveBeenCalledOnce();
  expect(result.current.tab.error).toBe('inspection.recorder.pendingCreation');
  await act(() => result.current.tab.open(runB));
  expect(api.create.mock.calls.map(call => call[2])).toEqual([runA, runA, runA, runB]);
  expect(api.create.mock.calls[0]).toEqual(api.create.mock.calls[2]);
  expect(api.save).toHaveBeenCalledTimes(2);
  expect(result.current.tab.url).toBe('/inspections/recordings/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  expect(open).not.toHaveBeenCalled();
  open.mockRestore();
});
it('loads a known created resource after recovery storage fails, even when another document advanced it', async () => {
  const runA = '77777777-7777-4777-8777-777777777777';
  const runB = '88888888-8888-4888-8888-888888888888';
  const recordA = recordForRun(runA, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  api.create
    .mockResolvedValueOnce(recordA)
    .mockResolvedValueOnce(recordForRun(runB, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'));
  api.remember.mockImplementationOnce(() => {
    throw new Error('inspection.recorder.storageFailed');
  });
  api.load.mockResolvedValue({ ...recordA, revision: 3 });
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const { result } = mount();
  await act(() => result.current.tab.open(runA));
  await act(() => result.current.tab.open(runB));
  expect(api.create.mock.calls.map(call => call[2])).toEqual([runA, runB]);
  expect(api.load).toHaveBeenCalledWith(recordA.id);
  expect(api.remember).toHaveBeenCalledWith(recordA.id, runA);
  expect(result.current.tab.error).toBe('');
  open.mockRestore();
});
function recordForRun(runId: string, id: string): RecordingDraft {
  return {
    ...candidate,
    id,
    content: {
      ...candidate.content,
      recording: {
        ...candidate.content.recording,
        runId,
        sourceCheckpointId: '55555555-5555-4555-8555-555555555555',
        sourceRevision: 1
      }
    }
  };
}
