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

import { ApiMessageError } from '@/core/http/api-message';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkflowEditor } from './use-workflow-editor';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
import { compileGraphDefinition } from '../flowgram/graph-definition';
import type { EditorCheckpoint } from '../model/editor-checkpoint';
const fixture = vi.hoisted(() => ({
  search: '',
  setSearch: vi.fn(),
  save: vi.fn(),
  publish: vi.fn(),
  execute: vi.fn(),
  trial: vi.fn(),
  loadRun: vi.fn(),
  checkpoint: vi.fn(),
  navigate: vi.fn(),
  schedule: vi.fn(),
  schedulePreview: vi.fn(),
  scheduleConsent: vi.fn(),
  unsaved: vi.fn(),
  cache: vi.fn(),
  invalidate: vi.fn(),
  openModels: vi.fn()
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ setQueryData: fixture.cache, invalidateQueries: fixture.invalidate })
}));
vi.mock('./use-direct-recording', () => ({
  useDirectRecording: () => ({ pending: false })
}));
vi.mock('./use-workflow-authorization', () => ({
  useWorkflowAuthorization: () => ({
    isCurrent: () => true,
    future: () => Promise.resolve(true),
    start: () => Promise.resolve('22222222-2222-4222-8222-222222222222'),
    view: { kind: 'closed' }
  })
}));
vi.mock('./use-editor-checkpoint-handoff', () => ({
  useEditorCheckpointHandoff: () => ({
    leaving: { current: false },
    pending: () => false,
    openModels: fixture.openModels
  })
}));
vi.mock('./use-workflow-unsaved-navigation', () => ({ useWorkflowUnsavedNavigation: fixture.unsaved }));
vi.mock('./use-workflow-recording-tab', () => ({
  useWorkflowRecordingTab: () => ({
    open: vi.fn(),
    pending: false,
    url: '',
    error: '',
    candidate: undefined,
    import: vi.fn()
  })
}));
vi.mock('../api/workflow-api', () => ({
  saveWorkflow: fixture.save,
  publishWorkflow: fixture.publish,
  executeWorkflow: fixture.execute,
  trialWorkflow: fixture.trial,
  loadWorkflowRun: fixture.loadRun
}));
vi.mock('../api/editor-checkpoint-api', () => ({ saveEditorCheckpoint: fixture.checkpoint }));
vi.mock('../api/schedule-api', () => ({
  applySchedule: fixture.schedule,
  loadSchedule: () => Promise.resolve({ configuration: { version: 0 } }),
  previewScheduleAuthorization: fixture.schedulePreview
}));
vi.mock('./use-workflow-schedule-authorization', () => ({
  useWorkflowScheduleAuthorization: () => ({ confirm: fixture.scheduleConsent, view: { input: undefined } })
}));
vi.mock('react-router-dom', () => ({
  useLocation: () => ({ state: null }),
  useNavigate: () => fixture.navigate,
  useNavigationType: () => 'POP',
  useSearchParams: () => [new URLSearchParams(fixture.search), fixture.setSearch]
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
// These admission tests start with a configured business-ready fixture, not an incomplete template.
vi.mock('../flowgram/workflow', async importOriginal => {
  const actual = await importOriginal<typeof import('../flowgram/workflow')>();
  return {
    ...actual,
    createDefaultPlanWorkflow: () => {
      const canvas = actual.createDefaultPlanWorkflow();
      const ready = canvas.nodes.find(node => node.type === 'pageReady')!;
      ready.data = { ...ready.data, readyText: 'Synthetic data loaded' };
      return canvas;
    }
  };
});
const storedDefinition = JSON.stringify({ graph: { defaultInputs: { proofCount: 42 } } });
describe('independent workflow editor admission', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixture.search = '';
    fixture.schedulePreview.mockImplementation((_id: string, input: { workflowRef: string }) =>
      Promise.resolve({
        required: false,
        fingerprint: '',
        workflowRef: input.workflowRef,
        configVersion: 1,
        profiles: []
      })
    );
    fixture.scheduleConsent.mockResolvedValue(false);
    fixture.publish.mockResolvedValue({ reference: 'workflow@1', version: 1 });
    fixture.execute.mockResolvedValue({ id: 'run' });
    fixture.checkpoint.mockImplementation(input =>
      Promise.resolve({
        id: 'checkpoint',
        revision: 1,
        editorSessionId: input.editorSessionId,
        workflowId: input.workflowId ?? null,
        baseDraftVersion: input.baseDraftVersion,
        editorJson: JSON.stringify(input.content),
        updatedAt: 1
      })
    );
    fixture.trial.mockResolvedValue({ id: 'trial-run', workflowId: 'trial-owner', workflowRef: 'trial-owner@draft-1' });
  });
  it('retains the first create key and frozen trial snapshot before recovery.prepared exists', async () => {
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    act(() => result.current.setName('Submitted trial'));
    fixture.checkpoint.mockRejectedValueOnce(new TypeError('Checkpoint response lost'));
    await act(() => result.current.save('trial'));
    expect(result.current.trialUncertain).toBe(true);
    expect(result.current.error).toBe('EDITOR_CHECKPOINT_CREATE_UNCERTAIN');
    expect(fixture.trial).not.toHaveBeenCalled();
    const first = structuredClone(fixture.checkpoint.mock.calls[0]![0]);
    expect(first).toHaveProperty('createRequestId', expect.stringMatching(/^[a-f0-9-]{36}$/));
    act(() => {
      result.current.setName('Later unsent edit');
      result.current.setWorkflow({ nodes: [], edges: [] });
    });
    await act(() => result.current.save('save'));
    expect(fixture.save).not.toHaveBeenCalled();
    await act(() => result.current.save('trial'));
    expect(fixture.checkpoint.mock.calls[1]![0]).toEqual(first);
    expect(fixture.trial.mock.lastCall?.[0]).toBe('Submitted trial');
    expect(fixture.trial).toHaveBeenCalledOnce();
    expect(result.current.name).toBe('Later unsent edit');
    expect(result.current.workflow.nodes).toEqual([]);
  });
  it('returns to the acknowledged trial checkpoint if the prior editor URL is still rendered', async () => {
    fixture.search = 'checkpoint=source&recording=recording&mode=record';
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    act(() => result.current.setName('Edited trial'));
    await act(() => result.current.save('trial'));
    expect(result.current.runId).toBe('trial-run');
    act(() => result.current.viewRun(undefined));
    const update = fixture.setSearch.mock.lastCall![0] as (current: URLSearchParams) => URLSearchParams;
    expect(Object.fromEntries(update(new URLSearchParams(fixture.search)))).toEqual({
      checkpoint: 'checkpoint',
      trial: 'trial-owner'
    });
  });
  it('uses a new create key only after the preceding trial admission is acknowledged', async () => {
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    act(() => result.current.setName('First trial'));
    await act(() => result.current.save('trial'));
    expect(result.current.trialUncertain).toBe(false);
    act(() => {
      result.current.viewRun(undefined);
      result.current.setName('Next trial');
    });
    await act(() => result.current.save('trial'));
    const first = fixture.checkpoint.mock.calls[0]![0];
    const next = fixture.checkpoint.mock.calls[1]![0];
    expect(first.createRequestId).toEqual(expect.stringMatching(/^[a-f0-9-]{36}$/));
    expect(next.createRequestId).toEqual(expect.stringMatching(/^[a-f0-9-]{36}$/));
    expect(next.createRequestId).not.toBe(first.createRequestId);
    expect(next.content.name).toBe('Next trial');
    expect(fixture.checkpoint).toHaveBeenCalledTimes(2);
    expect(fixture.trial).toHaveBeenCalledTimes(2);
  });
  it('guards an unchanged saved draft while its first trial checkpoint outcome is unknown', async () => {
    const canvas = createDefaultPlanWorkflow();
    const draft = {
      id: '12345678-1234-4234-8234-123456789012',
      name: 'Saved draft',
      draftVersion: 1,
      publishedVersion: 0,
      definitionJson: JSON.stringify(compileGraphDefinition(canvas))
    };
    const { result } = renderHook(() => useWorkflowEditor(draft));
    expect(fixture.unsaved.mock.lastCall?.[0]()).toBe(false);
    let reject!: (failure: Error) => void;
    fixture.checkpoint.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        })
    );
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.save('trial');
    });
    expect(fixture.unsaved.mock.lastCall?.[0]()).toBe(true);
    expect(fixture.unsaved.mock.lastCall?.[1]?.pending()).toBe(true);
    await act(async () => {
      reject(new TypeError('Response lost'));
      await pending;
    });
    expect(result.current.trialUncertain).toBe(true);
    expect(fixture.unsaved.mock.lastCall?.[0]()).toBe(true);
    act(() => result.current.handoff.openModels('ready'));
    expect(fixture.openModels).not.toHaveBeenCalled();
  });
  it('blocks checkpoint handoff until an in-flight save acknowledges the current draft version', async () => {
    let finish!: (value: unknown) => void;
    fixture.save.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    act(() => result.current.setName('Submitted draft'));
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.save('save');
      result.current.handoff.openModels('ready');
    });
    expect(fixture.openModels).not.toHaveBeenCalled();
    await act(async () => {
      finish({ definitionJson: storedDefinition, id: 'workflow', draftVersion: 1 });
      await pending;
    });
    act(() => result.current.handoff.openModels('ready'));
    expect(fixture.openModels).toHaveBeenCalledOnce();
    expect(result.current.draft?.draftVersion).toBe(1);
  });
  it('trials unsaved content once without saving, publishing or scheduling and returns to the same edits', async () => {
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    act(() => result.current.setName('Unsaved synthetic trial'));
    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.save('trial');
      void result.current.save('trial');
    });
    await act(async () => {
      await pending;
    });
    expect(fixture.trial).toHaveBeenCalledTimes(1);
    expect(fixture.checkpoint).toHaveBeenCalledTimes(1);
    expect(fixture.save).not.toHaveBeenCalled();
    expect(fixture.publish).not.toHaveBeenCalled();
    expect(fixture.schedule).not.toHaveBeenCalled();
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(fixture.navigate).not.toHaveBeenCalled();
    expect(result.current.runId).toBe('trial-run');
    expect(result.current.draft).toBeUndefined();
    act(() => result.current.viewRun(undefined));
    expect(result.current.name).toBe('Unsaved synthetic trial');
    expect(fixture.unsaved.mock.lastCall?.[0]()).toBe(true);
  });
  it('recovers a committed trial after a lost response without creating a new checkpoint or admission', async () => {
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    act(() => result.current.setName('Original attempt'));
    fixture.trial.mockRejectedValueOnce(new Error('Network disconnected'));
    await act(async () => {
      await result.current.save('trial');
    });
    expect(result.current.runId).toBeUndefined();
    fixture.loadRun.mockResolvedValue({
      id: 'checkpoint',
      workflowId: 'trial-owner',
      workflowRef: 'trial-owner@draft-1'
    });
    act(() => result.current.setName('Later unsaved edit'));
    await act(async () => {
      await result.current.save('trial');
    });
    expect(fixture.trial).toHaveBeenCalledTimes(1);
    expect(fixture.checkpoint).toHaveBeenCalledTimes(1);
    expect(fixture.loadRun).toHaveBeenCalledWith('checkpoint');
    expect(result.current.runId).toBe('checkpoint');
    expect(result.current.name).toBe('Later unsaved edit');
  });
  it('retries a not-yet-admitted attempt with the same checkpoint and submitted contents', async () => {
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    act(() => result.current.setName('Submitted name'));
    fixture.trial.mockRejectedValueOnce(new Error('Transport failed'));
    await act(async () => {
      await result.current.save('trial');
    });
    const original = fixture.trial.mock.calls[0];
    fixture.loadRun.mockRejectedValueOnce(new ApiMessageError('Not found', { status: 404 }));
    act(() => result.current.setName('Later edit'));
    await act(async () => {
      await result.current.save('trial');
    });
    expect(fixture.trial.mock.calls[1]).toEqual(original);
    expect(fixture.checkpoint).toHaveBeenCalledTimes(1);
    expect(result.current.name).toBe('Later edit');
  });
  it('retries a legacy checkpoint with its original definition and total after editor migration', async () => {
    fixture.search = 'checkpoint=checkpoint&attempt=checkpoint';
    const canvas = createDefaultPlanWorkflow();
    delete canvas.nodes[0]!.data!.runTimeoutMs;
    canvas.nodes[0]!.data!.timeoutMs = 90000;
    const original = compileGraphDefinition(canvas);
    const checkpoint = {
      id: 'checkpoint',
      revision: 1,
      editorSessionId: 'session',
      workflowId: null,
      baseDraftVersion: 0,
      updatedAt: 0,
      editorJson: JSON.stringify({ name: 'Legacy attempt', canvas, nodeId: '' })
    };
    fixture.loadRun.mockRejectedValueOnce(new ApiMessageError('Not found', { status: 404 }));
    const { result } = renderHook(() => useWorkflowEditor(undefined, checkpoint));
    await act(async () => {
      await result.current.save('trial');
    });
    expect(fixture.trial.mock.lastCall?.[1]).toEqual(original);
    expect(fixture.trial.mock.lastCall?.[3]).toBe(90000);
    expect(fixture.checkpoint).not.toHaveBeenCalled();
  });
  it('restores an uncertain attempt after refresh and resolves the original run without another POST', async () => {
    fixture.search = 'checkpoint=checkpoint&attempt=checkpoint';
    const checkpoint = {
      id: 'checkpoint',
      revision: 1,
      editorSessionId: 'session',
      workflowId: null,
      baseDraftVersion: 0,
      updatedAt: 0,
      editorJson: JSON.stringify({ name: 'Frozen unsaved', canvas: createDefaultPlanWorkflow(), nodeId: '' })
    };
    fixture.loadRun.mockResolvedValueOnce({ id: 'checkpoint', workflowId: 'owner', workflowRef: 'owner@draft-1' });
    const { result } = renderHook(() => useWorkflowEditor(undefined, checkpoint));
    expect(result.current.trialUncertain).toBe(true);
    await act(async () => {
      await result.current.save('run');
    });
    expect(fixture.publish).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.save('trial');
    });
    expect(fixture.trial).not.toHaveBeenCalled();
    expect(fixture.checkpoint).not.toHaveBeenCalled();
    expect(result.current.runId).toBe('checkpoint');
    expect(result.current.name).toBe('Frozen unsaved');
  });
  it('admits only one save and execution for two same-turn clicks', async () => {
    let complete: (value: unknown) => void = () => undefined;
    fixture.save.mockReturnValue(
      new Promise(resolve => {
        complete = resolve;
      })
    );
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.save('run');
      void result.current.save('run');
    });
    expect(fixture.save).toHaveBeenCalledTimes(1);
    await act(async () => {
      complete({ definitionJson: storedDefinition, id: 'workflow', draftVersion: 1 });
      await pending;
    });
    expect(fixture.publish).toHaveBeenCalledTimes(1);
    expect(fixture.execute).toHaveBeenCalledWith('workflow@1', { proofCount: 42 }, 120000);
    expect(result.current.busy).toBe(false);
    expect(result.current.runId).toBe('run');
    expect(fixture.navigate).toHaveBeenCalledWith('/inspections/workflow/edit?run=run', { replace: true });
  });
  it('preserves an unsaved canvas and name when inspecting and leaving history', () => {
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    const canvas = { nodes: [{ id: 'unsaved', type: 'report', data: { title: 'Unsaved node' } }], edges: [] };
    act(() => {
      result.current.setName('Unsaved name');
      result.current.snapshotRef.current = () => canvas;
    });
    act(() => result.current.viewRun('old-run'));
    expect(result.current.runId).toBe('old-run');
    act(() => result.current.viewRun(undefined));
    expect(result.current.name).toBe('Unsaved name');
    expect(result.current.workflow.nodes).toEqual(canvas.nodes);
    expect(fixture.save).not.toHaveBeenCalled();
    expect(fixture.navigate).not.toHaveBeenCalled();
  });
  it('retains the hidden trial owner for subsequent attempts and promotes it only on explicit save', async () => {
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    await act(() => result.current.save('trial'));
    act(() => result.current.viewRun(undefined));
    await act(() => result.current.save('trial'));
    expect(fixture.trial.mock.calls[1]?.[4]).toEqual({ id: 'trial-owner', draftVersion: 0 });
    expect(result.current.historyWorkflowId).toBe('trial-owner');
    act(() => result.current.viewRun(undefined));
    fixture.save.mockResolvedValue({
      id: 'trial-owner',
      draftVersion: 1,
      publishedVersion: 0,
      definitionJson: storedDefinition
    });
    await act(() => result.current.save('save'));
    expect(fixture.save.mock.lastCall?.[2]).toEqual({ id: 'trial-owner', draftVersion: 0 });
    expect(fixture.publish).not.toHaveBeenCalled();
  });
  it('restored trial edits remain unsaved and later edits survive pending trial admission', async () => {
    const { result } = renderHook(() =>
      useWorkflowEditor(undefined, {
        id: 'checkpoint',
        revision: 1,
        editorSessionId: 'session',
        workflowId: null,
        baseDraftVersion: 0,
        updatedAt: 1,
        editorJson: JSON.stringify({ name: 'Restored unsaved', canvas: createDefaultPlanWorkflow(), nodeId: '' })
      })
    );
    expect(fixture.unsaved.mock.lastCall?.[0]()).toBe(true);
    let finish!: (value: unknown) => void;
    fixture.trial.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = result.current.save('trial');
      await Promise.resolve();
    });
    act(() => result.current.setName('Changed while admitting'));
    await act(async () => {
      finish({ id: 'trial-run', workflowId: 'trial-owner' });
      await pending;
    });
    act(() => result.current.viewRun(undefined));
    expect(result.current.name).toBe('Changed while admitting');
    expect(fixture.unsaved.mock.lastCall?.[0]()).toBe(true);
  });
  it('retains safe state after a failed write without exposing an upstream body', async () => {
    fixture.save.mockRejectedValue(new Error('private upstream response'));
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    await act(() => result.current.save('run'));
    expect(result.current.error).toBe('inspection.workflow.saveFailed');
    expect(result.current.busy).toBe(false);
    expect(fixture.publish).not.toHaveBeenCalled();
    expect(fixture.execute).not.toHaveBeenCalled();
  });
  it('does not compare the frozen runtime canvas against the editable draft', () => {
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    act(() => result.current.viewRun('old-run'));
    result.current.snapshotRef.current = () => ({
      nodes: [{ id: 'historical', type: 'report', data: { title: 'Old version' } }],
      edges: []
    });
    const isDirty = fixture.unsaved.mock.lastCall?.[0] as () => boolean;
    expect(isDirty()).toBe(false);
  });
  it('does not enable a timer on save, but applies an explicit fixed published version', async () => {
    fixture.save.mockResolvedValue({ definitionJson: storedDefinition, id: 'workflow', draftVersion: 1 });
    fixture.schedule.mockResolvedValue({ dispatchEnabled: false });
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    await act(() => result.current.save('save'));
    expect(fixture.schedule).not.toHaveBeenCalled();
    await act(() => result.current.save('schedule'));
    expect(fixture.schedule).toHaveBeenCalledWith(
      'workflow',
      expect.objectContaining({
        workflowRef: 'workflow@1',
        enabled: false,
        intervalMs: 60000,
        timeoutMs: 120000,
        expectedVersion: 0
      })
    );
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(result.current.notice).toBe('inspection.schedule.processOff');
  });
  it('uses a total budget independently of the open-page timeout for run and schedule', async () => {
    fixture.save.mockResolvedValue({ definitionJson: storedDefinition, id: 'workflow', draftVersion: 1 });
    fixture.schedule.mockResolvedValue({ dispatchEnabled: false });
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    act(() =>
      result.current.setWorkflow(current => ({
        ...current,
        nodes: current.nodes.map(node =>
          node.type === 'openPage'
            ? {
                ...node,
                data: {
                  ...node.data,
                  timeoutMs: 7000,
                  runTimeoutMs: 90000,
                  scheduleEnabled: true,
                  intervalSeconds: 120
                }
              }
            : node
        )
      }))
    );
    await act(() => result.current.save('schedule'));
    expect(fixture.schedule).toHaveBeenCalledWith(
      'workflow',
      expect.objectContaining({
        workflowRef: 'workflow@1',
        enabled: true,
        intervalMs: 120000,
        timeoutMs: 90000,
        expectedVersion: 0
      })
    );
    await act(() => result.current.save('run'));
    expect(fixture.execute).toHaveBeenCalledWith('workflow@1', expect.any(Object), 90000);
  });
  it.each(['frequency', 'timeout', 'inputs', 'name'])(
    'invalidates schedule confirmation when editor %s changes',
    async change => {
      fixture.save.mockResolvedValue({
        name: 'Flow',
        definitionJson: storedDefinition,
        id: 'workflow',
        draftVersion: 1
      });
      fixture.schedulePreview.mockResolvedValue({
        required: true,
        fingerprint: 'fingerprint',
        workflowRef: 'workflow@1',
        configVersion: 1,
        profiles: [
          {
            revisionId: 'p@1',
            name: 'Vision',
            model: 'vision',
            connectionId: 'connection',
            connectionLabel: 'synthetic@example.test'
          }
        ]
      });
      let finish!: (value: boolean) => void;
      fixture.scheduleConsent.mockImplementation(
        () =>
          new Promise<boolean>(resolve => {
            finish = resolve;
          })
      );
      const { result } = renderHook(() => useWorkflowEditor(undefined));
      act(() =>
        result.current.setWorkflow(current => ({
          ...current,
          nodes: current.nodes.map(node =>
            node.type === 'openPage'
              ? { ...node, data: { ...node.data, scheduleEnabled: true, intervalSeconds: 120 } }
              : node
          )
        }))
      );
      let operation!: Promise<void>;
      await act(async () => {
        operation = result.current.save('schedule');
        await new Promise(resolve => setTimeout(resolve, 0));
      });
      expect(fixture.scheduleConsent).toHaveBeenCalledOnce();
      act(() => {
        if (change === 'name') result.current.setName('Changed');
        else
          result.current.setWorkflow(current => ({
            ...current,
            ...(change === 'inputs' ? { variables: { sample: { type: 'string', default: 'changed' } } } : {}),
            nodes: current.nodes.map(node =>
              node.type === 'openPage'
                ? {
                    ...node,
                    data: {
                      ...node.data,
                      ...(change === 'frequency'
                        ? { intervalSeconds: 180 }
                        : change === 'timeout'
                          ? { runTimeoutMs: 45000 }
                          : {})
                    }
                  }
                : node
            )
          }));
      });
      await act(async () => {
        finish(true);
        await operation;
      });
      expect(fixture.schedule).not.toHaveBeenCalled();
      expect(result.current.error).toBe('inspection.schedule.authorization.stale');
    }
  );
  it.each([
    ['CHATGPT_SCHEDULE_AUTHORIZATION_REQUIRED', 'required'],
    ['CHATGPT_SCHEDULE_AUTHORIZATION_STALE', 'stale'],
    ['CHATGPT_SCHEDULE_AUTHORIZATION_REVOKED', 'revoked'],
    ['CHATGPT_SCHEDULE_AUTHORIZATION_INVALID', 'stale'],
    ['CHATGPT_REAUTH_REQUIRED', 'reauthenticate'],
    ['SCHEDULE_VERSION_CONFLICT', 'stale']
  ])('maps %s through the actual write error path', async (code, key) => {
    fixture.save.mockResolvedValue({ name: 'Flow', definitionJson: storedDefinition, id: 'workflow', draftVersion: 1 });
    fixture.publish.mockRejectedValueOnce(new Error(code));
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    await act(() => result.current.save('schedule'));
    expect(result.current.error).toBe(`inspection.schedule.authorization.${key}`);
    expect(fixture.schedule).not.toHaveBeenCalled();
  });
  it('keeps the acknowledged draft version when publication fails and retries the same workflow', async () => {
    const saved = { definitionJson: storedDefinition, id: 'workflow', draftVersion: 1, publishedVersion: 0 };
    fixture.save.mockResolvedValue(saved);
    fixture.publish.mockRejectedValueOnce(new Error('MODEL_PROFILE_UNAVAILABLE'));
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    await act(() => result.current.save('publish'));
    expect(result.current.draft).toEqual(saved);
    expect(fixture.cache).toHaveBeenCalledWith(['inspection', 'workflow', saved.id], saved);
    expect(result.current.error).toBe('MODEL_PROFILE_UNAVAILABLE');
    expect(fixture.unsaved.mock.lastCall?.[0]()).toBe(false);
    await act(() => result.current.save('publish'));
    expect(fixture.save.mock.calls[1]?.[2]).toEqual(saved);
    expect(fixture.navigate).toHaveBeenCalledWith('/inspections/workflow/edit', { replace: true });
  });
  it('retains the published version when run admission fails without issuing an automatic retry', async () => {
    fixture.save.mockResolvedValue({
      definitionJson: storedDefinition,
      id: 'workflow',
      draftVersion: 2,
      publishedVersion: 0
    });
    fixture.execute.mockRejectedValueOnce(new Error('WORKFLOW_ALREADY_ACTIVE'));
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    await act(() => result.current.save('run'));
    expect(result.current.draft?.publishedVersion).toBe(1);
    expect(result.current.error).toBe('WORKFLOW_ALREADY_ACTIVE');
    expect(result.current.runId).toBeUndefined();
    expect(fixture.execute).toHaveBeenCalledTimes(1);
  });
  it('does not overwrite canvas edits made while a save is pending', async () => {
    let finish: (value: unknown) => void = () => undefined;
    fixture.save.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const { result } = renderHook(() => useWorkflowEditor(undefined));
    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.save('save');
    });
    const edited = { nodes: [{ id: 'later', type: 'report', data: { title: 'Later edit' } }], edges: [] };
    act(() => result.current.setWorkflow(edited));
    await act(async () => {
      finish({ definitionJson: storedDefinition, id: 'workflow', draftVersion: 1 });
      await pending;
    });
    expect(result.current.workflow).toEqual(edited);
    expect(fixture.unsaved.mock.lastCall?.[0]()).toBe(true);
  });
});

it('rejects an incomplete explicit login before any checkpoint or trial request', async () => {
  fixture.checkpoint.mockClear();
  fixture.trial.mockClear();
  const { result } = renderHook(() => useWorkflowEditor(undefined));
  act(() =>
    result.current.setWorkflow(current => ({
      ...current,
      nodes: [...current.nodes, { id: 'signin', type: 'signIn', data: {} }]
    }))
  );
  await act(() => result.current.save('trial'));
  expect(fixture.checkpoint).not.toHaveBeenCalled();
  expect(fixture.trial).not.toHaveBeenCalled();
  expect(result.current.error).toBe('LOGIN_REFERENCE_REQUIRED');
});

it('saves imported recording steps from the editable draft after leaving the frozen runtime canvas', async () => {
  fixture.search = '';
  fixture.save.mockClear();
  fixture.save.mockImplementation((name, definition) =>
    Promise.resolve({
      id: 'saved-recording',
      name,
      draftVersion: 1,
      publishedVersion: 0,
      definitionJson: JSON.stringify(definition)
    })
  );
  const { result } = renderHook(() => useWorkflowEditor(undefined));
  act(() => {
    result.current.setName('Recorded fixture');
    result.current.viewRun('recording-run');
  });
  const check = result.current.workflow.nodes.find(node => node.type === 'naturalCheck')!;
  act(() => result.current.recording.begin());
  act(() => result.current.recording.insert([{ type: 'tap', target: 'Increment' }], check.id));
  expect(fixture.save).not.toHaveBeenCalled();
  expect(result.current.runId).toBe('recording-run');
  act(() => result.current.viewRun(undefined));
  await act(() => result.current.save('save'));
  expect(JSON.stringify(fixture.save.mock.calls[0]![1])).toContain('Increment');
  expect(result.current.draft?.draftVersion).toBe(1);
  act(() => result.current.recording.undo());
  expect(result.current.workflow.nodes.some(node => node.type === 'stepGroup')).toBe(false);
});

it('retains the authored viewport when returning from a recording run and importing steps', () => {
  fixture.search = '';
  const { result } = renderHook(() => useWorkflowEditor(undefined));
  const viewport = { zoom: 0.7, scrollX: 140, scrollY: 260 };
  act(() => {
    result.current.viewportRef.current = () => viewport;
    result.current.viewRun('recording-run');
  });
  act(() => {
    result.current.viewportRef.current = undefined;
  });
  act(() => result.current.recording.begin());
  const check = result.current.workflow.nodes.find(node => node.type === 'naturalCheck')!;
  act(() => result.current.recording.insert([{ type: 'tap', target: 'Apply' }], check.id));
  act(() => result.current.viewRun(undefined));
  expect(result.current.canvasView?.viewport).toEqual(viewport);
});

it('restores historical authoring metadata and retains the authoring actions and manual assertion canvas', () => {
  fixture.search = '';
  fixture.save.mockClear();
  const authoring = { instruction: 'Historical instruction', model: 'language@1', vision: 'vision@1', scope: '' };
  const canvas = createDefaultPlanWorkflow();
  const checkpoint: EditorCheckpoint = {
    id: '12345678-1234-4234-8234-123456789012',
    revision: 2,
    editorSessionId: '22345678-1234-4234-8234-123456789012',
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({ name: 'Historical manual Flow', canvas, nodeId: '', authoring })
  };
  const { result } = renderHook(() => useWorkflowEditor(undefined, checkpoint));
  expect(result.current.authoring).toMatchObject(authoring);
  expect(result.current.authoring.generate).toEqual(expect.any(Function));
  expect(result.current.workflow.nodes.some(node => node.type === 'naturalCheck')).toBe(true);
  expect(result.current.name).toBe('Historical manual Flow');
  expect(fixture.save).not.toHaveBeenCalled();
});

it.each(['trial', 'run', 'schedule'] as const)('rejects missing login labels before %s writes', async mode => {
  vi.clearAllMocks();
  const { result } = renderHook(() => useWorkflowEditor(undefined));
  act(() =>
    result.current.setWorkflow(current => ({
      ...current,
      nodes: [
        ...current.nodes,
        {
          id: 'signin',
          type: 'signIn',
          data: {
            credentialRef: 'cred:00000000-0000-4000-8000-000000000001@1',
            loginMode: 'manual',
            readyText: 'Welcome'
          }
        }
      ]
    }))
  );
  await act(() => result.current.save(mode));
  expect(result.current.error).toBe('LOGIN_LOCATOR_REQUIRED');
  for (const call of [
    fixture.checkpoint,
    fixture.trial,
    fixture.save,
    fixture.publish,
    fixture.execute,
    fixture.schedule
  ])
    expect(call).not.toHaveBeenCalled();
});
it('still saves an incomplete managed-login draft without publishing or running it', async () => {
  vi.clearAllMocks();
  const { result } = renderHook(() => useWorkflowEditor(undefined));
  act(() =>
    result.current.setWorkflow(current => {
      const open = current.nodes.find(node => node.type === 'openPage')!;
      const next = current.edges.find(edge => edge.sourceNodeID === open.id)!;
      return {
        ...current,
        nodes: [
          ...current.nodes,
          {
            id: 'signin',
            type: 'signIn',
            data: {
              credentialRef: 'cred:00000000-0000-4000-8000-000000000001@1',
              loginMode: 'manual'
            }
          }
        ],
        edges: [
          ...current.edges.map(edge => (edge === next ? { ...edge, targetNodeID: 'signin' } : edge)),
          { sourceNodeID: 'signin', targetNodeID: next.targetNodeID }
        ]
      };
    })
  );
  await act(() => result.current.save('save'));
  expect(fixture.save).toHaveBeenCalledTimes(1);
  for (const call of [fixture.publish, fixture.execute, fixture.schedule, fixture.trial])
    expect(call).not.toHaveBeenCalled();
});
