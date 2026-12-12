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
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiMessageError } from '@/core/http/api-message';
import { useDirectRecording } from './use-direct-recording';
import { readDirectAttempt } from './direct-recording-attempt';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
import type { AuthoringDraft } from '../model/authoring';
import type { RecordingDraft } from '../model/recording-workspace';
import { loadRecording, startDirectRecording, loadRecordingExecutors } from '../api/recording-workspace-api';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session: {} }) }));
const identity = vi.hoisted(() => ({ owner: 'alice:workspace-a' }));
vi.mock('../model/workspace-authoring', () => ({ workspaceOwner: () => identity.owner }));
vi.mock('../api/recording-workspace-api', () => ({
  startDirectRecording: vi.fn(),
  loadRecordingExecutors: vi.fn(),
  loadRecording: vi.fn()
}));
const URL = 'http://127.0.0.1:4200/.tmp/fixture.html';
const ID = '11111111-1111-4111-8111-111111111111';
beforeEach(() => {
  identity.owner = 'alice:workspace-a';
  sessionStorage.clear();
  vi.mocked(loadRecordingExecutors).mockResolvedValue([{ collectorIdentity: 'main-default-collector', ready: true }]);
  vi.spyOn(window, 'open').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
function setup(draft: { current: AuthoringDraft }, path = '/inspections/new', enabled = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const replace = vi.fn();
  const adopt = vi.fn();
  const showWorkspace = vi.fn();
  const hook = renderHook(
    () =>
      useDirectRecording({
        enabled,
        freshCanvas: createDefaultPlanWorkflow(),
        snapshot: () => draft.current,
        viewport: () => undefined,
        replace,
        adopt,
        showWorkspace,
        blocked: () => false
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MemoryRouter initialEntries={[path]}>
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        </MemoryRouter>
      )
    }
  );
  return { ...hook, replace, adopt, showWorkspace };
}

it.each([
  { path: '/inspections/new?mode=record', enabled: true, open: true },
  { path: '/inspections/new', enabled: true, open: true },
  ...[
    'mode=canvas',
    'mode=practice&checkpoint=older',
    'checkpoint=restored',
    'mode=record&checkpoint=old',
    'recording=candidate',
    'run=frozen',
    'trial=owner',
    'attempt=pending',
    'proposal=review'
  ].map(search => ({
    path: '/inspections/new?' + search,
    enabled: true,
    open: false
  })),
  { path: '/inspections/existing/edit?mode=record', enabled: false, open: false }
])('opens the URL form on eligible direct entry only ($path)', ({ path, enabled, open }) => {
  const hook = setup({ current: { name: '', canvas: createDefaultPlanWorkflow() } }, path, enabled);
  expect(hook.result.current.open).toBe(open);
  expect(startDirectRecording).not.toHaveBeenCalled();
  expect(window.open).not.toHaveBeenCalled();
});
it('probes the practice executor and opens only on explicit launch', async () => {
  vi.mocked(startDirectRecording).mockImplementationOnce(input => Promise.resolve(reply(input)));
  const hook = setup({ current: { name: '', canvas: createDefaultPlanWorkflow() } }, '/inspections/new?mode=practice');
  expect(hook.result.current.open).toBe(true);
  expect(hook.result.current.target).toBe('http://practice.hertzbeat.invalid/en-us/');
  await waitFor(() => expect(hook.result.current.collector).toBe('main-default-collector'));
  expect(startDirectRecording).not.toHaveBeenCalled();
  await act(() => hook.result.current.start());
  expect(startDirectRecording).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ targetUrl: hook.result.current.target })
  );
  expect(window.open).not.toHaveBeenCalled();
});
it('keeps a retained ordinary start separate and leaves authored drafts alone on the practice entry', async () => {
  const draft = { current: { name: '', canvas: createDefaultPlanWorkflow() } };
  const first = setup(draft);
  vi.mocked(startDirectRecording).mockRejectedValueOnce(new Error('unconfirmed'));
  await prepare(first);
  await act(() => first.result.current.start());
  first.unmount();
  const recover = setup(draft, '/inspections/new?mode=practice');
  expect(recover.result.current.target).toBe(URL);
  expect(recover.result.current.practice).toBe(false);
  expect(recover.result.current.retained).toBe(true);
  recover.unmount();
  const edited = setup({ current: { ...draft.current, name: 'Existing work' } }, '/inspections/new?mode=practice');
  expect(edited.result.current.open).toBe(false);
  expect(edited.replace).not.toHaveBeenCalled();
  expect(startDirectRecording).toHaveBeenCalledOnce();
});
it('uses the sole ready practice browser after a previously chosen executor goes offline', async () => {
  vi.mocked(loadRecordingExecutors)
    .mockResolvedValueOnce([
      { collectorIdentity: 'first', ready: true },
      { collectorIdentity: 'second', ready: true }
    ])
    .mockResolvedValueOnce([{ collectorIdentity: 'first', ready: true }]);
  const hook = setup({ current: { name: '', canvas: createDefaultPlanWorkflow() } }, '/inspections/new?mode=practice');
  await waitFor(() => expect(hook.result.current.collector).toBe('first'));
  act(() => hook.result.current.setCollector('second'));
  expect(hook.result.current.collector).toBe('second');
  await act(() => hook.result.current.refreshExecutors());
  await waitFor(() => expect(hook.result.current.collector).toBe('first'));
  expect(startDirectRecording).not.toHaveBeenCalled();
});
async function prepare(hook: ReturnType<typeof setup>) {
  act(() => {
    hook.result.current.show();
    hook.result.current.setTarget(URL);
  });
  await waitFor(() => {
    expect(hook.result.current.collector).toBe('main-default-collector');
    expect(hook.result.current.executors.isFetching).toBe(false);
  });
}
function reply(input: Parameters<typeof startDirectRecording>[0]): RecordingDraft {
  const editor = JSON.parse(input.editorJson) as RecordingDraft['content'];
  return {
    id: ID,
    revision: 4,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    content: {
      ...editor,
      recording: {
        sourceCheckpointId: '22222222-2222-4222-8222-222222222222',
        sourceRevision: 1,
        runId: '33333333-3333-4333-8333-333333333333',
        scope: 'direct-recording',
        phase: 'idle',
        steps: [],
        captureSteps: [],
        targetNodeId: '',
        direct: {
          targetUrl: input.targetUrl,
          collectorIdentity: input.collectorIdentity,
          state: 'started'
        }
      }
    }
  };
}

it.each([
  ['BROWSER_TARGET_DNS_UNRESOLVED', 'inspection.authorization.unresolved'],
  ['BROWSER_TARGET_HARD_DENY', 'browserDomain.evidence.HARD_DENY'],
  ['BROWSER_TARGET_AUTHORIZATION_REQUIRED', 'browserDomain.evidence.APPROVABLE'],
  ['BROWSER_TARGET_POLICY_CONFLICT', 'browserDomain.errors.conflict'],
  ['BROWSER_TARGET_REALM_CHANGED', 'inspection.authorization.realmChanged'],
  ['BROWSER_TARGET_WEBSOCKET_UNSUPPORTED', 'inspection.execution.error.BROWSER_TARGET_WEBSOCKET_UNSUPPORTED'],
  ['BROWSER_TARGET_LIMIT', 'inspection.execution.error.BROWSER_TARGET_LIMIT'],
  ['DIRECT_RECORDING_CLEANUP_PENDING', 'inspection.recorder.browserClosing'],
  ['BROWSER_SCOPE_BUSY', 'inspection.recorder.interactiveBrowsersBusy'],
  ['BROWSER_DOMAIN_START_FAILED', 'inspection.recorder.direct.startFailed'],
  ['BROWSER_TARGET_DNS_UNRESOLVED_DETAIL', 'inspection.recorder.direct.startFailed'],
  ['DIRECT_RECORDING_START_FAILED', 'inspection.recorder.direct.startFailed']
])('explains confirmed startup refusal %s and keeps the saved workbench link', async (errorCode, key) => {
  vi.mocked(startDirectRecording).mockImplementationOnce(input => {
    const saved = reply(input);
    saved.content.recording.phase = 'interrupted';
    saved.content.recording.direct!.state = 'interrupted';
    saved.content.recording.errorCode = errorCode;
    return Promise.resolve(saved);
  });
  const hook = setup({ current: { name: '', canvas: createDefaultPlanWorkflow() } });
  await prepare(hook);
  await act(() => hook.result.current.start());
  expect(hook.result.current.error).toBe(key);
  expect(hook.result.current.url).toBe(`/inspections/recordings/${ID}`);
  expect(hook.result.current.open).toBe(true);
  expect(hook.result.current.retained).toBe(false);
  expect(hook.adopt).toHaveBeenCalledOnce();
  expect(window.open).not.toHaveBeenCalled();
  expect(hook.showWorkspace).not.toHaveBeenCalled();
});

it.each([
  new ApiMessageError('Failed to fetch'),
  new ApiMessageError('Service unavailable', { status: 503 }),
  new ApiMessageError('BROWSER_TARGET_DNS_UNRESOLVED', { status: 503 }),
  new ApiMessageError('BROWSER_TARGET_DNS_UNRESOLVED: lookup fixture.invalid', { status: 503 }),
  new ApiMessageError('inspection.worker.lookup fixture.invalid', { status: 503 })
])('retries only the durable creation fields after an uncertain result and a remount', async failure => {
  vi.mocked(startDirectRecording)
    .mockRejectedValueOnce(failure)
    .mockImplementationOnce(input => Promise.resolve(reply(input)));
  const draft = { current: { name: '', canvas: createDefaultPlanWorkflow() } };
  const first = setup(draft);
  await prepare(first);
  await act(() => first.result.current.start());
  expect(first.result.current.error).toBe('inspection.recorder.direct.startUncertain');
  const { clientId, ...durable } = vi.mocked(startDirectRecording).mock.calls[0]![0];
  expect(typeof clientId).toBe('string');
  expect(readDirectAttempt(identity.owner)?.input).toEqual(durable);
  expect(JSON.stringify([sessionStorage, localStorage]).includes(clientId!)).toBe(false);
  first.unmount();
  const restored = setup(draft);
  await prepare(restored);
  await act(() => restored.result.current.start());
  expect(startDirectRecording).toHaveBeenLastCalledWith(durable);
  expect(restored.showWorkspace).toHaveBeenCalledExactlyOnceWith(`/inspections/recordings/${ID}`, undefined);
  expect(restored.adopt).toHaveBeenCalledTimes(1);
  expect(restored.replace).toHaveBeenCalledTimes(1);
});

it('keeps the current form pending until one accepted recording opens in the editor', async () => {
  let finish!: (value: RecordingDraft) => void;
  vi.mocked(startDirectRecording).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const hook = setup({ current: { name: '', canvas: createDefaultPlanWorkflow() } });
  await prepare(hook);
  let starting!: Promise<void>;
  act(() => {
    starting = hook.result.current.start();
    void hook.result.current.start();
  });
  expect(hook.result.current.pending).toBe(true);
  expect(hook.result.current.open).toBe(true);
  expect(startDirectRecording).toHaveBeenCalledOnce();
  expect(window.open).not.toHaveBeenCalled();
  expect(hook.showWorkspace).not.toHaveBeenCalled();
  await act(async () => {
    finish(reply(vi.mocked(startDirectRecording).mock.calls[0]![0]));
    await starting;
  });
  const request = vi.mocked(startDirectRecording).mock.calls[0]![0];
  expect(hook.showWorkspace).toHaveBeenCalledOnce();
  expect(hook.showWorkspace.mock.calls[0]?.[1]?.clientId === request.clientId).toBe(true);
  expect(hook.showWorkspace.mock.calls[0]).toMatchObject([
    `/inspections/recordings/${ID}`,
    { owner: identity.owner, id: ID, revision: 4 }
  ]);
  expect(hook.result.current.open).toBe(false);
  expect(hook.result.current.pending).toBe(false);
});

it.each(['started', 'interrupted'] as const)(
  'preserves an editor change made while a %s result was in flight',
  async state => {
    let finish!: (value: RecordingDraft) => void;
    vi.mocked(startDirectRecording).mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const draft = { current: { name: 'Original', canvas: createDefaultPlanWorkflow() } };
    const hook = setup(draft);
    await prepare(hook);
    let pending!: Promise<void>;
    act(() => {
      pending = hook.result.current.start();
    });
    await waitFor(() => expect(startDirectRecording).toHaveBeenCalledOnce());
    draft.current = { ...draft.current, name: 'A newer unsaved name' };
    await act(async () => {
      const saved = reply(vi.mocked(startDirectRecording).mock.calls[0]![0]);
      if (state === 'interrupted') {
        saved.content.recording.direct!.state = state;
        saved.content.recording.phase = state;
        saved.content.recording.errorCode = 'BROWSER_DOMAIN_START_FAILED';
      }
      finish(saved);
      await pending;
    });
    expect(hook.replace).not.toHaveBeenCalled();
    expect(hook.showWorkspace).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(hook.result.current.url).toBe(`/inspections/recordings/${ID}`);
    expect(hook.result.current.error).toBe(
      state === 'interrupted' ? 'inspection.recorder.direct.startFailed' : 'inspection.authoring.conflict'
    );
  }
);

it('blocks a corrupted retained attempt instead of silently opening another browser', async () => {
  sessionStorage.setItem('inspection-direct-recording:alice:workspace-a', '{broken');
  const hook = setup({ current: { name: '', canvas: createDefaultPlanWorkflow() } });
  await prepare(hook);
  await act(() => hook.result.current.start());
  expect(startDirectRecording).not.toHaveBeenCalled();
  expect(hook.result.current.error).toBe('inspection.recorder.direct.recoveryInvalid');
  expect(sessionStorage.getItem('inspection-direct-recording:alice:workspace-a')).toBe('{broken');
});

it('fences a late response after an owner change and retains recovery only for the original owner', async () => {
  let finish!: (value: RecordingDraft) => void;
  vi.mocked(startDirectRecording).mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const hook = setup({ current: { name: '', canvas: createDefaultPlanWorkflow() } });
  await prepare(hook);
  let pending!: Promise<void>;
  act(() => {
    pending = hook.result.current.start();
  });
  await waitFor(() => expect(startDirectRecording).toHaveBeenCalledOnce());
  identity.owner = 'bob:workspace-b';
  hook.rerender();
  await act(async () => {
    finish(reply(vi.mocked(startDirectRecording).mock.calls[0]![0]));
    await pending;
  });
  expect(hook.showWorkspace).not.toHaveBeenCalled();
  expect(hook.adopt).not.toHaveBeenCalled();
  expect(hook.replace).not.toHaveBeenCalled();
  expect(hook.result.current.url).toBe('');
  expect(hook.result.current.target).toBe('');
  expect(hook.result.current.pending).toBe(false);
  expect(sessionStorage.getItem('inspection-direct-recording:alice:workspace-a')).toContain(ID);
  expect(sessionStorage.getItem('inspection-direct-recording:bob:workspace-b')).toBeNull();

  identity.owner = 'alice:workspace-a';
  const saved = reply(readDirectAttempt(identity.owner)!.input);
  saved.content.recording.direct!.initialClaim = true;
  vi.mocked(loadRecording).mockResolvedValueOnce(saved);
  hook.rerender();
  await prepare(hook);
  await act(() => hook.result.current.start());
  expect(loadRecording).toHaveBeenCalledExactlyOnceWith(ID);
  expect(startDirectRecording).toHaveBeenCalledOnce();
  expect(hook.showWorkspace).toHaveBeenCalledExactlyOnceWith(`/inspections/recordings/${ID}`, undefined);
});

it('deduplicates manual probe retries and blocks starting with stale ready evidence', async () => {
  const hook = setup({ current: { name: '', canvas: createDefaultPlanWorkflow() } });
  await prepare(hook);
  let finish!: (value: Awaited<ReturnType<typeof loadRecordingExecutors>>) => void;
  vi.mocked(loadRecordingExecutors).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  let first!: Promise<void>;
  let second!: Promise<void>;
  act(() => {
    first = hook.result.current.refreshExecutors();
    second = hook.result.current.refreshExecutors();
  });
  await waitFor(() => expect(hook.result.current.executors.isFetching).toBe(true));
  expect(loadRecordingExecutors).toHaveBeenCalledTimes(2);
  await act(() => hook.result.current.start());
  expect(startDirectRecording).not.toHaveBeenCalled();
  await act(async () => {
    finish([{ collectorIdentity: 'main-default-collector', ready: false, reasonCode: 'BROWSER_EGRESS_UNVERIFIED' }]);
    await Promise.all([first, second]);
  });
  await waitFor(() => expect(hook.result.current.executors.isFetching).toBe(false));
  await act(() => hook.result.current.start());
  expect(startDirectRecording).not.toHaveBeenCalled();
  act(() => hook.result.current.close());
  await act(() => hook.result.current.refreshExecutors());
  expect(loadRecordingExecutors).toHaveBeenCalledTimes(2);
  act(() => hook.result.current.show());
  vi.mocked(loadRecordingExecutors).mockResolvedValueOnce([
    { collectorIdentity: 'main-default-collector', ready: true }
  ]);
  await act(() => hook.result.current.refreshExecutors());
  await waitFor(() => expect(hook.result.current.executors.data?.[0]?.ready).toBe(true));
});
