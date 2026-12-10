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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from '../api/recording-workspace-api';
import { RecordingWorkspaceHeader } from '../components/recording-workspace-header';
import { RecordingNotices } from '../components/recording-workspace-notices';
import { inspectionQueryKeys } from '../model/inspection-query-keys';
import { recordingRecoveryKey, type RecordingContent, type RecordingDraft } from '../model/recording-workspace';
import { useRecordingWorkspace } from './use-recording-workspace';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});
const id = '11111111-1111-4111-8111-111111111111';
const owner = 'operator';
const key = recordingRecoveryKey(owner, id);
const button = (name: string) => screen.getByRole('button', { name: `inspection.recorder.${name}` });

function workbench(phase: RecordingContent['phase'], direct?: NonNullable<RecordingContent['direct']>['state']) {
  const recording: RecordingContent = {
    sourceCheckpointId: id,
    sourceRevision: 1,
    runId: id,
    scope: 'root',
    targetNodeId: '',
    phase,
    steps: [{ type: 'tap', target: 'Saved' }],
    captureSteps: [{ type: 'tap', target: 'Confirmed capture' }],
    ...(direct ? { direct: { state: direct, collectorIdentity: 'local', targetUrl: 'https://example.test/' } } : {})
  };
  const draft: RecordingDraft = {
    id,
    revision: 21,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    content: { name: 'Draft', nodeId: '', canvas: { nodes: [], edges: [] }, recording }
  };
  vi.spyOn(api, 'loadRecordingScopes').mockResolvedValue([]);
  vi.spyOn(api, 'loadRecording').mockResolvedValue(draft);
  const revise = vi.spyOn(api, 'reviseRecording').mockResolvedValue(draft);
  const edit = vi.spyOn(api, 'editRecording').mockResolvedValue(draft);
  const client = new QueryClient();
  function Document() {
    const state = useRecordingWorkspace(owner, draft);
    return (
      <>
        <RecordingWorkspaceHeader state={state} />
        <RecordingNotices state={state} />
      </>
    );
  }
  render(
    <QueryClientProvider client={client}>
      <Document />
    </QueryClientProvider>
  );
  return { revise, edit, client, draft };
}

function branch(name: string, updatedAt: number, outcomeUnknown = false) {
  const raw = JSON.stringify({
    updatedAt,
    content: { revision: 17, scope: 'root', targetNodeId: '', steps: [{ type: 'tap', target: name }], outcomeUnknown }
  });
  localStorage.setItem(`${key}:${name}`, raw);
  return raw;
}

it.each([
  ['review', 'closed'],
  ['idle', 'closed'],
  ['returned', undefined],
  ['imported', undefined]
] as const)('discards only the selected local branch without a claim in %s / %s', async (phase, direct) => {
  const older = branch('Older edit', 1);
  const unknown = branch('Unconfirmed', 2, true);
  const { revise, edit } = workbench(phase, direct);
  expect(localStorage.getItem(`${key}:Unconfirmed`)).toBe(unknown);
  expect(button('reviewConfirmed')).toBeDisabled();
  expect(button('keepSaved')).toBeEnabled();
  if (phase === 'imported') expect(screen.queryByRole('button', { name: 'inspection.recorder.claim' })).toBeNull();
  fireEvent.click(button('keepSaved'));
  await waitFor(() => expect(localStorage.getItem(`${key}:Unconfirmed`)).toBeNull());
  expect(localStorage.getItem(`${key}:Older edit`)).toBe(older);
  expect(button('restore')).toBeDisabled();
  expect(button('discardRecovery')).toBeEnabled();
  fireEvent.click(button('discardRecovery'));
  await waitFor(() => expect(localStorage.getItem(`${key}:Older edit`)).toBeNull());
  if (direct) expect(button('keepSaved')).toBeDisabled();
  expect(revise).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
});

it('rechecks the phase before a reader can discard from a stale closed view', async () => {
  const raw = branch('Unconfirmed', 2, true);
  const { client, draft, revise, edit } = workbench('review', 'closed');
  const active = structuredClone(draft);
  active.content.recording.phase = 'recording';
  active.content.recording.direct!.state = 'started';
  client.setQueryData(inspectionQueryKeys.recording(owner, id), active);
  expect(button('keepSaved')).toBeEnabled();
  fireEvent.click(button('keepSaved'));
  await screen.findByText('inspection.recorder.conflict');
  expect(localStorage.getItem(`${key}:Unconfirmed`)).toBe(raw);
  expect(revise).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
});

it('a claimed closed review discards the local branch without acknowledging a different durable capture', async () => {
  branch('Unconfirmed', 2, true);
  const { revise, edit } = workbench('review', 'closed');
  fireEvent.click(button('claim'));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'inspection.recorder.claim' })).toBeNull());
  fireEvent.click(button('keepSaved'));
  await waitFor(() => expect(localStorage.getItem(`${key}:Unconfirmed`)).toBeNull());
  expect(revise.mock.calls.map(([, action]) => action)).toEqual(['claim']);
  expect(edit).not.toHaveBeenCalled();
  expect(button('keepSaved')).toBeEnabled();
});

it.each([
  ['interrupted', 'closed'],
  ['recording', 'started'],
  ['review', undefined]
] as const)('keeps durable or unresolved capture recovery behind a writer claim in %s / %s', async (phase, direct) => {
  if (phase !== 'interrupted') branch('Unconfirmed', 2, true);
  const { revise, edit } = workbench(phase, direct);
  expect(button('keepSaved')).toBeDisabled();
  fireEvent.click(button('claim'));
  await waitFor(() => expect(button('keepSaved')).toBeEnabled());
  fireEvent.click(button('keepSaved'));
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  expect(revise.mock.calls.map(([, action]) => action)).toEqual(['claim', 'interrupt']);
});

it('keeps restore disabled on a returned record even in a claimed document', async () => {
  const raw = branch('Older edit', 1);
  const { revise, edit } = workbench('returned');
  fireEvent.click(button('claim'));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'inspection.recorder.claim' })).toBeNull());
  expect(revise.mock.calls.map(([, action]) => action)).toEqual(['claim']);
  expect(button('restore')).toBeDisabled();
  expect(localStorage.getItem(`${key}:Older edit`)).toBe(raw);
  expect(edit).not.toHaveBeenCalled();
});
