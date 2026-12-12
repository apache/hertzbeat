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
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, onTestFinished, vi } from 'vitest';
import { useRecordingWorkspace } from './use-recording-workspace';
import type { RecordingCreator, RecordingDraft } from '../model/recording-workspace';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
const api = vi.hoisted(() => ({
  scopes: ['root'],
  load: vi.fn(),
  revise: vi.fn(),
  edit: vi.fn(),
  perform: vi.fn(),
  bind: vi.fn(),
  assertion: vi.fn(),
  restart: vi.fn()
}));
vi.mock('../api/recording-workspace-api', async original => ({
  ...(await original<typeof import('../api/recording-workspace-api')>()),
  loadRecording: api.load,
  reviseRecording: api.revise,
  editRecording: api.edit,
  bindRecordingCredential: api.bind,
  saveRecordingAssertion: api.assertion,
  restartDirectRecording: api.restart
}));
vi.mock('./use-recording-browser', async original => ({
  ...(await original<typeof import('./use-recording-browser')>()),
  useRecordingBrowser: () => ({
    scopes: api.scopes,
    scope: 'root',
    select: vi.fn(),
    held: false,
    busy: false,
    continuity: 0,
    error: '',
    perform: api.perform
  })
}));
const draft: RecordingDraft = {
  id: '11111111-1111-4111-8111-111111111111',
  revision: 1,
  workflowId: null,
  baseDraftVersion: 0,
  updatedAt: 1,
  content: {
    name: 'Fixture',
    nodeId: '',
    canvas: { nodes: [], edges: [] },
    recording: {
      sourceCheckpointId: '22222222-2222-4222-8222-222222222222',
      sourceRevision: 1,
      runId: '33333333-3333-4333-8333-333333333333',
      phase: 'review',
      targetNodeId: '',
      scope: 'root',
      captureSteps: [],
      steps: [{ type: 'tap', target: 'Apply' }]
    }
  }
};
async function claimInterruptedDraft() {
  const initial = structuredClone(draft);
  initial.content.recording.direct = {
    state: 'interrupted',
    targetUrl: 'http://localhost/fixture',
    collectorIdentity: 'executor'
  };
  initial.content.recording.phase = 'interrupted';
  api.load.mockResolvedValueOnce(initial);
  api.revise.mockResolvedValueOnce({ ...initial, revision: 2 });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const owner = 'restart-owner';
  const hook = renderHook(() => useRecordingWorkspace(owner, initial), { wrapper });
  onTestFinished(() => {
    hook.unmount();
    vi.clearAllMocks();
  });
  await act(() => hook.result.current.claim());
  return { hook, client, key: keys.recording(owner, initial.id), initial };
}

it.each([
  ['BROWSER_SCOPE_BUSY', 'inspection.recorder.interactiveBrowsersBusy'],
  ['BROWSER_TARGET_DNS_UNRESOLVED', 'inspection.authorization.unresolved'],
  ['BROWSER_TARGET_POLICY_CONFLICT', 'browserDomain.errors.conflict'],
  ['DIRECT_RECORDING_CLEANUP_PENDING', 'inspection.recorder.browserClosing'],
  ['BROWSER_DOMAIN_START_FAILED', 'inspection.recorder.direct.startFailed'],
  ['UNKNOWN_RECORDING_ERROR', 'inspection.recorder.saveFailed']
])('explains the refused reopen %s and keeps the claimed draft retryable', async (code, expected) => {
  const { hook, initial } = await claimInterruptedDraft();
  const refused = structuredClone(initial);
  refused.revision = 3;
  refused.content.recording.errorCode = code;
  api.restart.mockResolvedValueOnce(refused);
  await act(() => hook.result.current.restart!());
  expect(api.restart).toHaveBeenCalledOnce();
  expect(hook.result.current.error).toBe(expected);
  expect(hook.result.current.writable).toBe(true);
  expect(hook.result.current.canRestart).toBe(true);
  expect(hook.result.current.draft).toEqual(refused);
});

it('ignores an older refused reopen when a newer revision already records cleanup pending', async () => {
  const { hook, client, key, initial } = await claimInterruptedDraft();
  const newer = structuredClone(initial);
  newer.revision = 4;
  newer.content.recording.errorCode = 'DIRECT_RECORDING_CLEANUP_PENDING';
  const older = structuredClone(initial);
  older.revision = 3;
  older.content.recording.errorCode = 'BROWSER_TARGET_DNS_UNRESOLVED';
  api.restart.mockImplementationOnce(() => {
    client.setQueryData(key, newer);
    return Promise.resolve(older);
  });
  await act(() => hook.result.current.restart!());
  expect(client.getQueryData(key)).toEqual(newer);
  expect(hook.result.current.error).toBe('');
});

it.each([
  ['RECORDING_DOCUMENT_CONFLICT', 'inspection.recorder.conflict', false],
  ['DIRECT_RECORDING_CLEANUP_PENDING', 'inspection.recorder.browserClosing', true],
  ['inspection.worker.lookup fixture.invalid', 'inspection.recorder.saveFailed', true]
] as const)(
  'keeps the document fence and hides worker detail on a rejected reopen: %s',
  async (code, expected, writable) => {
    const { hook } = await claimInterruptedDraft();
    api.restart.mockRejectedValueOnce(new ApiMessageError(code, { status: 409 }));
    await act(() => hook.result.current.restart!());
    expect(hook.result.current.error).toBe(expected);
    expect(hook.result.current.writable).toBe(writable);
    expect(hook.result.current.canRestart).toBe(writable);
  }
);

it('requires explicit document claim and keeps ordinary edits across close without executing or saving the Flow', async () => {
  localStorage.clear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.recording('owner', draft.id), draft);
  api.load.mockResolvedValue(draft);
  api.revise.mockResolvedValue({ ...draft, revision: 2 });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useRecordingWorkspace('owner', draft), { wrapper });
  expect(hook.result.current.writable).toBe(false);
  expect(api.revise).not.toHaveBeenCalled();
  await act(() => hook.result.current.claim());
  expect(hook.result.current.writable).toBe(true);
  act(() => hook.result.current.change([{ type: 'tap', target: 'Edited ' }], 'check'));
  expect(hook.result.current.steps[0]?.target).toBe('Edited ');
  act(() => hook.result.current.change([{ type: 'tap', target: 'Edited fixture' }], 'check'));
  expect(hook.result.current.dirty).toBe(true);
  hook.unmount();
  expect(api.edit).not.toHaveBeenCalled();
  const reopened = renderHook(() => useRecordingWorkspace('owner', { ...draft, revision: 2 }), { wrapper });
  expect(reopened.result.current.recovery).toBe(true);
  expect(reopened.result.current.writable).toBe(false);
  expect(JSON.stringify(localStorage)).toContain('Edited fixture');
  expect(JSON.stringify(localStorage)).not.toContain('clientId');
  reopened.unmount();
  localStorage.clear();
});

it('offers preserved confirmed capture after restart and refresh without replacing saved steps until review', async () => {
  localStorage.clear();
  const resumed: RecordingDraft = {
    ...draft,
    content: {
      ...draft.content,
      recording: {
        ...draft.content.recording,
        captureSteps: [{ type: 'tap', target: 'Confirmed before disconnect' }],
        direct: { state: 'started', targetUrl: 'http://localhost/fixture', collectorIdentity: 'executor' }
      }
    }
  };
  api.load.mockResolvedValue(resumed);
  api.revise.mockResolvedValue({ ...resumed, revision: 2 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.recording('owner', draft.id), resumed);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useRecordingWorkspace('owner', resumed), { wrapper });
  expect(hook.result.current.confirmedCapture).toBe(true);
  expect(hook.result.current.steps).toEqual(draft.content.recording.steps);
  expect(hook.result.current.dirty).toBe(false);
  await act(() => hook.result.current.claim());
  await act(() => hook.result.current.reviewCapture!());
  expect(hook.result.current.steps).toEqual(resumed.content.recording.captureSteps);
  expect(hook.result.current.dirty).toBe(true);
  expect(client.getQueryData<RecordingDraft>(keys.recording('owner', draft.id))?.content.recording.steps).toEqual(
    draft.content.recording.steps
  );
  expect(api.edit).not.toHaveBeenCalled();
  hook.unmount();
  localStorage.clear();
});

it('claims an idle restarted document without starting a new capture over its retained confirmed steps', async () => {
  localStorage.clear();
  api.perform.mockClear().mockResolvedValue({});
  const resumed: RecordingDraft = {
    ...draft,
    content: {
      ...draft.content,
      recording: {
        ...draft.content.recording,
        phase: 'idle',
        steps: [],
        captureSteps: [{ type: 'tap', target: 'Confirmed before restart' }],
        direct: { state: 'started', targetUrl: 'http://localhost/fixture', collectorIdentity: 'executor' }
      }
    }
  };
  api.load.mockResolvedValue(resumed);
  api.revise.mockResolvedValue({ ...resumed, revision: 2 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.recording('owner', draft.id), resumed);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useRecordingWorkspace('owner', resumed), { wrapper });
  await act(() => hook.result.current.claim());
  expect(api.perform.mock.calls.map(([action]) => String(action))).toEqual(['take']);
  expect(hook.result.current.confirmedCapture).toBe(true);
  expect(hook.result.current.captureNeedsReview).toBe(true);
  await act(() => hook.result.current.browser.perform('record'));
  expect(api.perform.mock.calls.map(([action]) => String(action))).toEqual(['take']);
  await act(() => {
    hook.result.current.discardRecovery();
    return Promise.resolve();
  });
  expect(hook.result.current.captureNeedsReview).toBe(false);
  await act(() => hook.result.current.browser.perform('record'));
  expect(api.perform.mock.calls.map(([action]) => String(action))).toEqual(['take', 'record']);
  hook.unmount();
  localStorage.clear();
});

it('saves explicit profile through revision API and trusts only saved server canvas', async () => {
  localStorage.clear();
  api.edit.mockClear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.recording('profile-owner', draft.id), draft);
  api.revise.mockResolvedValue({ ...draft, revision: 2 });
  const saved = {
    ...draft,
    revision: 3,
    content: {
      ...draft.content,
      canvas: {
        nodes: [
          {
            id: 'open',
            type: 'openPage',
            data: { targetUrl: 'https://example.org', replayProfile: 'authorized-site-v1' }
          }
        ],
        edges: []
      }
    }
  };
  api.edit.mockResolvedValue(saved);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useRecordingWorkspace('profile-owner', draft), { wrapper });
  expect(api.edit).not.toHaveBeenCalled();
  await act(() => hook.result.current.claim());
  await act(() => hook.result.current.setReplayProfile!('authorized-site-v1'));
  expect(api.edit).toHaveBeenCalledWith(
    draft.id,
    expect.any(String),
    expect.objectContaining({ revision: 2, replayProfile: 'authorized-site-v1', steps: draft.content.recording.steps })
  );
  expect(client.getQueryData<RecordingDraft>(keys.recording('profile-owner', draft.id))?.content.canvas).toEqual(
    saved.content.canvas
  );
  hook.rerender();
  expect(hook.result.current.draft.content.canvas).toEqual(saved.content.canvas);
  hook.unmount();
  localStorage.clear();
});

it('requires a fresh explicit client claim after remount even for saved review steps', async () => {
  localStorage.clear();
  api.revise.mockClear();
  const saved = {
    ...draft,
    content: { ...draft.content, recording: { ...draft.content.recording, targetNodeId: 'check', captureSteps: [] } }
  };
  api.load.mockResolvedValue(saved);
  api.revise.mockResolvedValue({ ...saved, revision: 2 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.recording('owner', saved.id), saved);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const first = renderHook(() => useRecordingWorkspace('owner', saved), { wrapper });
  await act(() => first.result.current.claim());
  expect(first.result.current.writable).toBe(true);
  const firstClient = api.revise.mock.calls.at(-1)?.[3];
  first.unmount();
  const reopened = renderHook(() => useRecordingWorkspace('owner', saved), { wrapper });
  expect(reopened.result.current.writable).toBe(false);
  await act(() => reopened.result.current.claim());
  expect(reopened.result.current.writable).toBe(true);
  expect(api.revise.mock.calls.at(-1)?.[3]).not.toBe(firstClient);
  reopened.unmount();
  localStorage.clear();
});

it.each(['CREDENTIAL_REVOKED', 'RECORDING_DOCUMENT_CONFLICT'])(
  'keeps association error ownership for %s',
  async code => {
    localStorage.clear();
    const initial: RecordingDraft = {
      ...draft,
      content: {
        ...draft.content,
        recording: {
          ...draft.content.recording,
          authentication: { state: 'pending', afterStep: 0 }
        }
      }
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    api.load.mockResolvedValue(initial);
    api.revise.mockResolvedValue(initial);
    api.bind.mockRejectedValue(new ApiMessageError(code, { status: 409 }));
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const hook = renderHook(() => useRecordingWorkspace('synthetic-owner', initial), { wrapper });
    await act(() => hook.result.current.claim());
    const input = {
      credentialRef: 'synthetic-a',
      credentialBindingRef: 'synthetic-grant',
      loginMode: 'ai' as const,
      readyText: 'Dashboard'
    };
    if (code === 'CREDENTIAL_REVOKED') {
      await act(async () => {
        await expect(hook.result.current.saveCredential!(input)).rejects.toThrow(`credentials.errors.${code}`);
      });
      expect(hook.result.current.error).toBe('');
      expect(hook.result.current.writable).toBe(true);
    } else {
      await act(() => hook.result.current.saveCredential!(input));
      expect(hook.result.current.error).toBe('inspection.recorder.conflict');
      expect(hook.result.current.writable).toBe(false);
    }
  }
);

const writerScopes = ['match', 'owner', 'id', 'revision', 'standalone'] as const;
it.each(writerScopes)('claims the observed revision once with the scoped writer (%s)', async scope => {
  localStorage.clear();
  api.perform.mockClear().mockResolvedValue({});
  api.revise.mockClear();
  api.scopes = [];
  const initial: RecordingDraft = structuredClone(draft);
  Object.assign(initial.content.recording, {
    phase: 'idle',
    steps: [],
    direct: {
      state: 'started',
      initialClaim: true,
      targetUrl: 'https://example.org/',
      collectorIdentity: 'executor'
    }
  });
  api.load.mockClear().mockResolvedValue({ ...initial, revision: 9 });
  const client = new QueryClient();
  const observed = scope === 'revision' ? { ...initial, revision: initial.revision + 1 } : initial;
  client.setQueryData(keys.recording('owner', initial.id), observed);
  api.revise.mockResolvedValue({ ...observed, revision: observed.revision + 1 });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const writer: RecordingCreator = {
    owner: scope === 'owner' ? 'other-owner' : 'owner',
    id: scope === 'id' ? initial.content.recording.runId : initial.id,
    revision: initial.revision,
    clientId: crypto.randomUUID()
  };
  const handoff = scope === 'standalone' ? undefined : { writer, consumed: vi.fn() };
  const hook = renderHook(() => useRecordingWorkspace('owner', initial, handoff), { wrapper });
  await waitFor(() => expect(hook.result.current.writable).toBe(true));
  expect(api.perform).not.toHaveBeenCalled();
  api.scopes = ['root'];
  hook.rerender();
  await waitFor(() => expect(api.perform.mock.calls.map(([action]) => String(action))).toEqual(['take', 'record']));
  expect(api.revise).toHaveBeenCalledTimes(1);
  expect(api.load).not.toHaveBeenCalled();
  expect(api.revise).toHaveBeenCalledWith(initial.id, 'claim', observed.revision, expect.any(String));
  const claimant = api.revise.mock.calls[0]![3] as string;
  expect(claimant === writer.clientId).toBe(scope === 'match');
  expect(hook.result.current.domainApprovalClientId === claimant).toBe(true);
  if (handoff) expect(handoff.consumed).toHaveBeenCalledOnce();
  hook.unmount();
});

it('keeps a losing first-open claim fenced across later scope refreshes', async () => {
  localStorage.clear();
  api.perform.mockClear();
  api.revise.mockClear().mockRejectedValue(new Error('RECORDING_DRAFT_CONFLICT'));
  const initial: RecordingDraft = structuredClone(draft);
  Object.assign(initial.content.recording, {
    phase: 'idle',
    steps: [],
    direct: {
      state: 'started',
      initialClaim: true,
      targetUrl: 'https://example.org/',
      collectorIdentity: 'executor'
    }
  });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useRecordingWorkspace('owner', initial), { wrapper });
  await waitFor(() => expect(hook.result.current.error).toBe('inspection.recorder.conflict'));
  hook.rerender();
  expect(hook.result.current.writable).toBe(false);
  expect(api.revise).toHaveBeenCalledTimes(1);
  expect(api.perform).not.toHaveBeenCalled();
  hook.unmount();
});

it('preselects one existing check without a write and saves edited steps before binding a reviewed assertion', async () => {
  const initial = structuredClone(draft);
  initial.content.canvas.nodes = [{ id: 'final', type: 'naturalCheck' }];
  api.load.mockResolvedValueOnce(initial);
  api.revise.mockResolvedValueOnce({ ...initial, revision: 2 });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useRecordingWorkspace('review-operator', initial), { wrapper });
  onTestFinished(() => {
    hook.unmount();
    vi.clearAllMocks();
  });
  expect(hook.result.current.target).toBe('final');
  expect(hook.result.current.dirty).toBe(false);
  await act(() => hook.result.current.claim());
  const steps = [{ type: 'tap', target: 'Reviewed' }] as const;
  act(() => hook.result.current.change([...steps], 'final'));
  const edited = structuredClone(initial);
  edited.revision = 3;
  Object.assign(edited.content.recording, { steps, targetNodeId: 'final' });
  api.edit.mockResolvedValueOnce(edited);
  const assertion = { type: 'assertRequest', target: '/orders', value: '202' } as const;
  api.assertion.mockResolvedValueOnce({
    ...edited,
    revision: 4,
    content: { ...edited.content, recording: { ...edited.content.recording, reviewAssertion: assertion } }
  });
  await act(() => hook.result.current.saveAssertion('final', assertion));
  const writer = api.revise.mock.lastCall![3];
  expect(api.edit).toHaveBeenLastCalledWith(
    initial.id,
    writer,
    expect.objectContaining({ revision: 2, steps, targetNodeId: 'final' })
  );
  expect(api.assertion).toHaveBeenLastCalledWith(initial.id, writer, 3, 'final', assertion);
  expect(hook.result.current.draft.content.recording.reviewAssertion).toEqual(assertion);
  expect(hook.result.current.dirty).toBe(false);
});

it('requires an explicit choice for multiple checks and cannot write or discard uncertain recovery through assertion save', async () => {
  const initial = structuredClone(draft);
  initial.content.canvas.nodes = [
    { id: 'first', type: 'naturalCheck' },
    { id: 'other', type: 'naturalCheck' }
  ];
  const branch = `inspection-recording:ambiguous-owner:${draft.id}:retained`;
  const raw = JSON.stringify({
    updatedAt: 1,
    content: { revision: 1, steps: [], scope: 'root', targetNodeId: '', outcomeUnknown: true }
  });
  localStorage.setItem(branch, raw);
  api.load.mockResolvedValueOnce(initial);
  api.revise.mockResolvedValueOnce({ ...initial, revision: 2 });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useRecordingWorkspace('ambiguous-owner', initial), { wrapper });
  onTestFinished(() => {
    hook.unmount();
    localStorage.clear();
    vi.clearAllMocks();
  });
  await act(() => hook.result.current.claim());
  expect(hook.result.current.target).toBe('');
  const attempted = { type: 'assertText', target: 'Unexpected' } as const;
  await act(async () => {
    hook.result.current.change([], 'first');
    expect(await hook.result.current.saveAssertion('first', attempted)).toBe(false);
  });
  expect(hook.result.current.recoveryUncertain).toBe(true);
  expect(localStorage.getItem(branch)).toBe(raw);
  expect(api.assertion).not.toHaveBeenCalled();
  expect(api.edit).not.toHaveBeenCalled();
});
