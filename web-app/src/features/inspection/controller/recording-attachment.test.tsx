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
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiMessageError } from '@/core/http/api-message';
import * as pageApi from '../api/recording-page-api';
import * as api from '../api/recording-workspace-api';
import { inspectionQueryKeys } from '../model/inspection-query-keys';
import { recordingRecoveryKey, type RecordingDraft } from '../model/recording-workspace';
import { useRecordingWorkspace } from './use-recording-workspace';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

const runId = '33333333-3333-4333-8333-333333333333';
function directDraft(): RecordingDraft {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    revision: 1,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    content: {
      name: 'Orders',
      nodeId: '',
      canvas: { nodes: [], edges: [] },
      recording: {
        runId,
        sourceCheckpointId: '22222222-2222-4222-8222-222222222222',
        sourceRevision: 1,
        scope: 'root',
        targetNodeId: '',
        phase: 'idle',
        steps: [],
        captureSteps: [],
        direct: { state: 'started', targetUrl: 'https://example.test/orders', collectorIdentity: 'collector' }
      }
    }
  };
}

function openDocument(draft: RecordingDraft) {
  const client = new QueryClient();
  const useDocument = () => {
    const { data } = useQuery({
      queryKey: inspectionQueryKeys.recording('operator', draft.id),
      queryFn: () => api.loadRecording(draft.id),
      initialData: draft,
      staleTime: Infinity
    });
    return useRecordingWorkspace('operator', data);
  };
  return renderHook(useDocument, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
  });
}

it('a scope read from before takeover cannot interrupt a newly confirmed capture', async () => {
  vi.useFakeTimers();
  const draft = directDraft();
  const claimed = { ...draft, revision: 2 };
  let finishOldPoll!: (scopes: string[]) => void;
  const oldList = new Promise<string[]>(resolve => {
    finishOldPoll = resolve;
  });
  const listing = vi
    .spyOn(api, 'loadRecordingScopes')
    .mockResolvedValueOnce(['root'])
    .mockReturnValueOnce(oldList)
    .mockResolvedValue([]);
  vi.spyOn(api, 'loadRecording').mockResolvedValue(draft);
  vi.spyOn(api, 'reviseRecording').mockResolvedValue(claimed);
  let current = claimed;
  const commands = vi.spyOn(api, 'recordingCommand').mockImplementation((_, input) => {
    const desktop = {
      provider: 'neko' as const,
      sessionId: 'session',
      width: 1280,
      height: 720,
      serverUrl: `/api/inspection-workflows/runs/${runId}/browser-workspaces/root/desktop/${input.clientId}`
    };
    if (!['take', 'record', 'frame'].includes(input.action)) throw new Error(`Unexpected command ${input.action}`);
    current = structuredClone(current);
    current.revision++;
    if (input.action === 'record') current.content.recording.phase = 'recording';
    return Promise.resolve({ draft: current, reply: { desktop } });
  });
  const { result } = openDocument(draft);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(listing).toHaveBeenCalledTimes(2);
  await act(() => result.current.claim());
  expect(commands.mock.calls.map(([, input]) => input.action)).toEqual(['take', 'record']);
  expect(result.current.draft.content.recording.phase).toBe('recording');
  await act(async () => {
    finishOldPoll([]);
    await oldList;
  });
  expect(result.current.browser.held).toBe(true);
  expect(result.current.recovery).toBe(false);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.browser.held).toBe(false);
  expect(result.current.browser.error).toBe('WORKSPACE_CLOSED');
  expect(result.current.recovery).toBe(true);
});

function activeCapture() {
  let draft = directDraft();
  const recording = draft.content.recording;
  recording.phase = 'recording';
  recording.captureSteps = [
    { type: 'tap', target: 'Add a box!' },
    { type: 'tap', target: 'Reveal a new input' },
    { type: 'input', target: 'Search', value: 'HbMixed57', locator: { kind: 'label', name: 'Search' } }
  ];
  let writer = '';
  const requireWriter = (id: string) => {
    if (id !== writer) throw new ApiMessageError('RECORDING_DOCUMENT_CONFLICT', { status: 409 });
  };
  const scopes = vi.spyOn(api, 'loadRecordingScopes').mockResolvedValue(['root']);
  vi.spyOn(api, 'loadRecording').mockImplementation(() => Promise.resolve(draft));
  const claim = vi.spyOn(api, 'reviseRecording').mockImplementation((id, action, revision, clientId) => {
    expect([id, action, revision]).toEqual([draft.id, 'claim', draft.revision]);
    writer = clientId;
    draft = { ...draft, revision: revision + 1 };
    return Promise.resolve(draft);
  });
  const commands = vi.spyOn(api, 'recordingCommand').mockImplementation((id, command) => {
    expect(id).toBe(draft.id);
    requireWriter(command.clientId);
    draft = structuredClone(draft);
    draft.revision++;
    if (command.action === 'stop') {
      draft.content.recording.phase = 'review';
      draft.content.recording.steps = draft.content.recording.captureSteps;
      draft.content.recording.captureSteps = [];
    }
    return Promise.resolve({ draft, reply: {} });
  });
  vi.spyOn(api, 'closeDirectRecording').mockImplementation((id, clientId, revision) => {
    expect([id, revision]).toEqual([draft.id, draft.revision]);
    requireWriter(clientId);
    draft = structuredClone(draft);
    draft.revision++;
    draft.content.recording.direct!.state = 'closed';
    scopes.mockResolvedValue([]);
    return Promise.resolve(draft);
  });
  const page = vi.spyOn(pageApi, 'recordingPageCommand').mockImplementation((id, clientId, scope, request) => {
    expect([id, scope, request.action]).toEqual([draft.id, 'root', 'view']);
    requireWriter(clientId);
    return Promise.resolve({
      frame: { id: 'page', leaseId: writer, sequence: 52, interactive: true, image: 'YQ==', width: 800, height: 600 },
      inputSequence: 7
    });
  });
  return { open: () => openDocument(draft).result, draft, claim, commands, page, scopes };
}

it.each(['view', 'frame'])(
  'attaches an explicit claim to the same capture and fences the former writer on %s',
  async poll => {
    vi.useFakeTimers();
    const { open, draft, claim, commands, page, scopes } = activeCapture();
    const first = open();
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(claim).not.toHaveBeenCalled();
    expect(commands).not.toHaveBeenCalled();
    expect(page).not.toHaveBeenCalled();
    await act(() => first.current.claim());
    await act(() => vi.advanceTimersByTimeAsync(450));
    const oldPage = first.current.browser.page;
    expect(oldPage?.status).toBe('live');
    let finishScopeRead!: (scopes: string[]) => void;
    const pendingScopes = new Promise<string[]>(resolve => {
      finishScopeRead = resolve;
    });
    scopes.mockReturnValueOnce(pendingScopes);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(scopes.mock.lastCall).toEqual([draft.id]);
    expect(scopes.mock.results.at(-1)?.value).toBe(pendingScopes);
    const second = open();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(second.current.writable).toBe(false);
    expect(claim).toHaveBeenCalledTimes(1);
    await act(() => second.current.claim());
    const previous = claim.mock.calls[0]![3];
    const next = claim.mock.calls[1]![3];
    expect(previous).not.toBe(next);
    if (poll === 'view') {
      oldPage!.refresh();
      await act(() => vi.advanceTimersByTimeAsync(0));
    } else await act(() => first.current.browser.perform('frame'));
    expect(first.current.writable).toBe(false);
    expect(first.current.browser.held).toBe(false);
    expect(first.current.recovery).toBe(false);
    expect(first.current.browser.error).toBe('RECORDING_DOCUMENT_CONFLICT');
    expect(first.current.browser.page).toBeUndefined();
    if (oldPage?.status === 'live') oldPage.send(oldPage.frame, [{ type: 'key', key: 'Enter' }]);
    await act(() => vi.advanceTimersByTimeAsync(450));
    expect(second.current.browser.page).toMatchObject({ status: 'live', frame: { leaseId: next } });
    expect(second.current.draft.content.recording).toEqual(draft.content.recording);
    await act(() => second.current.browser.perform('stop'));
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(commands.mock.calls.filter(([, c]) => c.action !== 'frame').map(([, c]) => [c.clientId, c.action])).toEqual([
      [previous, 'take'],
      [next, 'take'],
      [next, 'stop']
    ]);
    expect({
      error: second.current.browser.error,
      phase: second.current.draft.content.recording.phase,
      steps: second.current.steps
    }).toEqual({ error: '', phase: 'review', steps: draft.content.recording.captureSteps });
    expect(page.mock.calls.every(([, , , r]) => r.action === 'view')).toBe(true);
    await act(() => second.current.cancel());
    await act(async () => {
      finishScopeRead([]);
      await pendingScopes;
    });
    expect(first.current.recovery).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    const reopened = open();
    expect(reopened.current.draft.content.recording.direct?.state).toBe('closed');
    expect(reopened.current.steps).toEqual(second.current.steps);
    expect(reopened.current.writable).toBe(false);
    expect(reopened.current.recovery).toBe(false);
    expect(localStorage.length).toBe(0);
    expect(claim).toHaveBeenCalledTimes(2);
  }
);

it('does not create recovery when an unclaimed document fails to read active recording scopes', async () => {
  vi.useFakeTimers();
  const { open, scopes, commands } = activeCapture();
  scopes.mockRejectedValue(new Error('Offline'));
  const reader = open();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(scopes).toHaveBeenCalledOnce();
  expect(reader.current.writable).toBe(false);
  expect(reader.current.recovery).toBe(false);
  expect(localStorage.length).toBe(0);
  expect(commands).not.toHaveBeenCalled();
});

it('keeps an unacknowledged authentication write for review even when the saved steps later match', async () => {
  vi.useFakeTimers();
  const { open, commands } = activeCapture();
  const owner = open();
  await act(() => owner.current.claim());
  await act(() => vi.advanceTimersByTimeAsync(450));
  const observed = owner.current.draft;
  commands.mockRejectedValueOnce(new Error('Response lost'));
  await act(() => owner.current.browser.perform('authInput', 'field', 'private fixture'));
  expect(commands.mock.lastCall?.[1].action).toBe('authInput');
  const raw = localStorage.getItem(localStorage.key(0)!)!;
  expect(JSON.parse(raw).content).toEqual({
    revision: observed.revision,
    scope: observed.content.recording.scope,
    targetNodeId: observed.content.recording.targetNodeId,
    steps: observed.content.recording.captureSteps,
    outcomeUnknown: true
  });
  const closed = structuredClone(observed);
  closed.revision++;
  closed.content.recording.phase = 'review';
  closed.content.recording.direct!.state = 'closed';
  closed.content.recording.steps = closed.content.recording.captureSteps;
  closed.content.recording.captureSteps = [];
  const reader = openDocument(closed).result;
  expect(reader.current.steps).toEqual(closed.content.recording.steps);
  expect(reader.current.recoveryUncertain).toBe(true);
  expect(localStorage.getItem(localStorage.key(0)!)).toBe(raw);
});

it('keeps an unknown local input behind explicit review even when a claim returns recording', async () => {
  vi.useFakeTimers();
  const { draft, open, commands, page } = activeCapture();
  const saved = {
    revision: draft.revision,
    steps: draft.content.recording.captureSteps,
    scope: 'root',
    targetNodeId: '',
    outcomeUnknown: true,
    pendingStep: { type: 'input', target: 'Search', value: 'Unconfirmed', locator: { kind: 'label', name: 'Search' } }
  };
  const branch = recordingRecoveryKey('operator', draft.id) + ':prior';
  localStorage.setItem(branch, JSON.stringify({ updatedAt: 1, content: saved }));
  const document = open();
  await act(() => document.current.claim());
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(document.current.writable).toBe(true);
  expect(document.current.recoveryUncertain).toBe(true);
  expect(document.current.browser.held).toBe(false);
  expect(commands).not.toHaveBeenCalled();
  expect(page).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(branch)!)).toMatchObject({ content: saved });
});
