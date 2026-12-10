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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as sessionContext from '@/core/auth/session-context';
import * as http from '@/core/http/api-message';
import * as api from '../api/recording-workspace-api';
import * as accounts from '../../credentials/api/credential-api';
import { RecordingAuthentication } from '../components/recording-authentication';
import { RecordingCredentialDialogPage } from '../pages/recording-credential-dialog';
import type { RecordingCredentialInput } from '../model/recording-authentication';
import { fillRecordingCredential, recordingPageCommand } from '../api/recording-page-api';
import { RecordingWorkspace } from '../components/recording-workspace';
import type { WorkspaceReply } from '../model/browser-workspace';
import type { RecordingDraft } from '../model/recording-workspace';
import { RecordingPageSession } from './recording-page-session';
import { useRecordingWorkspace } from './use-recording-workspace';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('@/platform/neko', () => ({ NekoViewer: () => <video aria-label="Neko desktop" /> }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const id = '11111111-1111-4111-8111-111111111111';
const clientId = '22222222-2222-4222-8222-222222222222';
const runId = '33333333-3333-4333-8333-333333333333';
const scope = 'direct-recording';
const leaseId = '44444444-4444-4444-8444-444444444444';
const frame = { id: 'surface-1', image: 'cGFnZQ==', width: 800, height: 600, interactive: true, sequence: 84, leaseId };
const snapshot = { id: 'snapshot', image: 'b2xk', width: 800, height: 600, buttons: [] };
const loginOrigin = 'https://login.example.test:443';
const approvalsPath = '/api/browser-domain-approvals/recordings/' + id;
const step = {
  type: 'input' as const,
  target: 'Search',
  value: 'HbX',
  locator: { kind: 'label' as const, name: 'Search' }
};

function openRecorder(
  neko = false,
  checkpoint: (draft: RecordingDraft) => WorkspaceReply = () => ({ frame: snapshot }),
  linked?: RecordingCredentialInput,
  observe?: (draft: RecordingDraft) => void
) {
  const initial: RecordingDraft = {
    id,
    workflowId: null,
    revision: 1,
    baseDraftVersion: 0,
    updatedAt: 1,
    content: {
      name: 'Orders',
      nodeId: '',
      canvas: { nodes: [{ id: 'open', type: 'openPage', data: { targetUrl: 'https://example.test/' } }], edges: [] },
      recording: {
        runId,
        sourceCheckpointId: runId,
        sourceRevision: 1,
        scope,
        targetNodeId: '',
        phase: 'idle',
        steps: [],
        captureSteps: [],
        direct: { state: 'started', initialClaim: true, collectorIdentity: 'local', targetUrl: 'https://example.test/' }
      }
    }
  };
  let draft = initial;
  vi.spyOn(api, 'reviseRecording').mockResolvedValue({ ...draft, revision: 2 });
  vi.spyOn(api, 'loadRecordingScopes').mockResolvedValue([scope]);
  const commands = vi.spyOn(api, 'recordingCommand').mockImplementation((_, { action, id: commandId }) => {
    draft = structuredClone(draft);
    draft.revision++;
    draft.content.recording.lastCommandId = commandId;
    if (action === 'record') {
      draft.content.recording.phase = 'recording';
      if (linked) draft.content.recording.authentication = { ...linked, afterStep: 0, state: 'configured' };
    }
    if (action === 'stop') {
      draft.content.recording.phase = 'review';
      draft.content.recording.steps = [step];
    }
    const desktop = {
      provider: 'neko' as const,
      sessionId: 'desktop',
      width: 800,
      height: 600,
      serverUrl: `/api/inspection-workflows/runs/${runId}/browser-workspaces/${scope}/desktop/${clientId}`
    };
    const reply = neko ? { desktop } : action === 'frame' ? checkpoint(draft) : {};
    observe?.(draft);
    return Promise.resolve({ draft, reply });
  });
  vi.spyOn(api, 'bindRecordingCredential').mockImplementation((_id, input) => {
    expect(input.expectedRevision).toBe(draft.revision);
    draft = structuredClone(draft);
    draft.revision++;
    const { credentialRef, credentialBindingRef, loginMode, readyText } = input;
    draft.content.recording.authentication = {
      credentialRef,
      credentialBindingRef,
      loginMode,
      readyText,
      state: 'configured',
      afterStep: 0
    };
    observe?.(draft);
    return Promise.resolve(draft);
  });
  function Workbench() {
    const state = useRecordingWorkspace('operator', initial, {
      writer: { id, owner: 'operator', revision: 1, clientId },
      consumed: () => {}
    });
    return (
      <RecordingWorkspace
        state={state}
        authentication={
          <RecordingAuthentication
            state={state}
            renderCredentialDialog={props => <RecordingCredentialDialogPage {...props} />}
          />
        }
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Workbench />
    </QueryClientProvider>
  );
  return commands;
}

function pendingRedirect(initiallyApproved = false) {
  vi.spyOn(sessionContext, 'useSession').mockReturnValue({
    session: { username: 'operator', authenticated: true, workspaceId: 'local', roles: ['ADMIN'], expiresAt: null },
    loading: false,
    retry: vi.fn()
  });
  const requestId = '55555555-5555-4555-8555-555555555555';
  const expiresAt = Date.now() + 60000;
  const pending = {
    requestId,
    origin: loginOrigin,
    targetId: 'login',
    kind: 'DOCUMENT',
    navigation: 'REDIRECT',
    resourceType: null,
    addresses: ['192.0.2.1'],
    port: 443,
    addressSetFingerprint: 'a'.repeat(64),
    executorZone: 'local',
    eligibility: 'APPROVABLE',
    canPersist: false,
    expiresAt
  };
  const state = { approved: initiallyApproved };
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    expect(new Headers(init?.headers).get('X-HertzBeat-Recording-Client')).toBe(clientId);
    expect(init?.credentials).toBe('same-origin');
    if (url === approvalsPath + '/pending')
      return Response.json({
        code: 0,
        data: {
          status: 'READY',
          capability: 'VERIFIED',
          code: 'BROWSER_TARGET_AUTHORIZATION_REQUIRED',
          policyRevision: '12',
          expiresAt,
          pending: state.approved ? [] : [pending]
        }
      });
    expect(url).toBe(approvalsPath + '/decisions/' + requestId);
    expect(init?.method).toBe('POST');
    expect(await new Response(init?.body).json()).toEqual({ choice: 'SESSION_ALLOW', expectedPolicyRevision: '12' });
    state.approved = true;
    return Response.json({
      code: 0,
      data: {
        outcome: 'ALLOW',
        code: 'BROWSER_TARGET_POLICY_APPLIED',
        policyRevision: '13',
        authorizationState: 'SYNCED'
      }
    });
  });
  return { state, fetch };
}

it.each(['initial', 'post-live'])(
  'keeps the held writer approval available during %s document approval',
  async stage => {
    const { state, fetch } = pendingRedirect();
    let finish!: (reply: unknown) => void;
    const waiting = new Promise(resolve => {
      finish = resolve;
    });
    let redirect = stage === 'initial';
    const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockImplementation((_, request) => {
      if ((request as { action: string }).action !== 'view') throw new Error('Unexpected page input');
      if (redirect && !state.approved) return waiting;
      return Promise.resolve({ frame, inputSequence: 7 });
    });
    const commands = openRecorder();
    await waitFor(() => expect(post).toHaveBeenCalled());
    if (!redirect) {
      await screen.findByRole('textbox', { name: 'inspection.browser.title' });
      redirect = true;
      fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.refresh' }));
    }
    const permission = await screen.findByRole('button', { name: 'browserDomain.approvals.allow' });
    expect(document.querySelector('[data-recording-tip]')).toBeNull();
    if (stage === 'initial') {
      expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull();
      expect(commands.mock.calls.map(([, command]) => command.action)).toEqual(['take']);
    }
    finish({ error: 'WORKSPACE_FRAME_UNAVAILABLE' });
    await screen.findByText('inspection.browser.disconnected');
    expect(screen.getByRole('button', { name: 'browserDomain.approvals.allow' })).toBe(permission);
    expect(screen.getByText(loginOrigin)).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull();
    fireEvent.click(permission);
    await waitFor(() => expect(state.approved).toBe(true));
    await waitFor(() =>
      expect(fetch.mock.calls.filter(([url]) => url === approvalsPath + '/pending').length).toBeGreaterThan(1)
    );
    fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.refresh' }));
    const surface = await screen.findByRole('textbox', { name: 'inspection.browser.title' });
    await waitFor(() => expect(commands.mock.calls.map(([, request]) => request.action)).toContain('record'));
    await screen.findByRole('button', { name: 'inspection.browser.recording.stop' });
    fireEvent.load(screen.getByRole('img', { name: 'inspection.browser.snapshot' }));
    expect(surface).toBeEnabled();
  }
);

it.each(['writer', 'scope', 'unsupported'])(
  'withdraws the pending approval when %s invalidates the held binding',
  async loss => {
    pendingRedirect();
    let finish!: (value: unknown) => void;
    let fail!: (reason: Error) => void;
    const waiting = new Promise((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockReturnValue(waiting);
    openRecorder();
    await waitFor(() => expect(post).toHaveBeenCalled());
    const allow = await screen.findByRole('button', { name: 'browserDomain.approvals.allow' });
    if (loss === 'scope') vi.mocked(api.loadRecordingScopes).mockResolvedValue([]);
    else
      fail(
        loss === 'writer'
          ? new http.ApiMessageError('WORKSPACE_OWNER_REQUIRED', { status: 403 })
          : new http.ApiMessageError('Method Not Allowed', { status: 405 })
      );
    await waitFor(() => expect(allow).not.toBeInTheDocument(), { timeout: 3500 });
    if (loss === 'scope')
      await act(async () => {
        finish({ frame, inputSequence: 0 });
        await waiting;
      });
    expect(screen.queryByRole('button', { name: 'browserDomain.approvals.allow' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull();
  }
);

it('opens the leased page on first claim, forwards a scaled click and mixed-case edits, then edits the stopped steps', async () => {
  const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockImplementation((_, request) => {
    const { action } = request as { action: string };
    return Promise.resolve(action === 'view' ? { frame, inputSequence: 7, selection: null } : { selection: null });
  });
  const commands = openRecorder();
  await screen.findByRole('button', { name: 'inspection.browser.recording.stop' });
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/inspection-workflows/recordings/' + id + '/page',
      expect.objectContaining({ action: 'view', clientId, scope, id: expect.any(String) }),
      expect.anything()
    )
  );
  const surface = await screen.findByRole('textbox', { name: 'inspection.browser.title' });
  fireEvent.load(screen.getByRole('img', { name: 'inspection.browser.snapshot' }));
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 400, 300));
  fireEvent.click(surface, { clientX: 90, clientY: 80 });
  fireEvent.input(surface, { target: { value: 'HbX' } });
  fireEvent.keyDown(surface, { key: 'Backspace' });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.recording.stop' }));
  await waitFor(() => expect(commands.mock.calls.some(([, v]) => v.action === 'stop')).toBe(true));
  const events = post.mock.calls
    .map(([, v]) => v as { action: string; interaction: unknown })
    .filter(v => v.action === 'interact');
  expect(events.map(v => v.interaction)).toEqual([
    { type: 'pointerDown', x: 160, y: 120, leaseId, sequence: 8 },
    { type: 'pointerUp', x: 160, y: 120, leaseId, sequence: 9 },
    { type: 'text', text: 'HbX', leaseId, sequence: 10 },
    { type: 'key', key: 'Backspace', leaseId, sequence: 11 }
  ]);
  for (const event of events) expect(event).toMatchObject({ clientId, scope, frameId: 'surface-1' });
  const value = await screen.findByDisplayValue('HbX');
  fireEvent.change(value, { target: { value: 'Edited' } });
  expect(screen.getByDisplayValue('Edited')).toBeEnabled();
});

it.each(['error', 'recordingError'] as const)(
  'clears a held page checkpoint %s only after matching semantic recovery',
  async field => {
    const expires = Date.now() + 60000;
    let reply: WorkspaceReply = {
      [field]: 'WORKSPACE_BUSY',
      frame: null,
      steps: [],
      leaseExpiresAt: field === 'error' ? null : expires
    };
    vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockResolvedValue({ frame, inputSequence: 2 });
    const checkpoint = vi.fn(() => reply);
    openRecorder(false, checkpoint);
    const warning = await screen.findByText('inspection.browser.auth.busy', {}, { timeout: 3500 });
    await screen.findByRole('textbox', { name: 'inspection.browser.title' });
    expect(warning).toBeVisible();
    reply = { steps: [], frame: null, leaseExpiresAt: expires };
    const previous = checkpoint.mock.calls.length;
    await waitFor(() => expect(checkpoint.mock.calls.length).toBeGreaterThan(previous), { timeout: 3500 });
    expect(warning).toBeVisible();
    reply = { steps: [step], frame: snapshot, leaseExpiresAt: expires };
    await waitFor(() => expect(warning).not.toBeInTheDocument(), { timeout: 3500 });
  }
);

it.each(['error', 'recordingError'] as const)(
  'clears a legacy poll %s when a fresh held page view resumes after login',
  async field => {
    const expires = Date.now() + 60000;
    let reply: WorkspaceReply = {
      [field]: 'WORKSPACE_BUSY',
      steps: [],
      frame: null,
      leaseExpiresAt: field === 'error' ? null : expires
    };
    let live = frame;
    let pageError = '';
    const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockImplementation((_, request) => {
      if ((request as { action: string }).action === 'interact') return Promise.resolve({ inputSequence: 1 });
      return Promise.resolve(pageError ? { error: pageError } : { frame: live, inputSequence: 0 });
    });
    const commands = openRecorder(false, () => reply, linkedAccount);
    const warning = await screen.findByText('inspection.browser.auth.busy', {}, { timeout: 3500 });
    reply = {
      recordingAuthentication: { afterStep: 0, state: 'complete' },
      steps: [step],
      frame: snapshot,
      leaseExpiresAt: expires
    };
    pageError = 'WORKSPACE_FRAME_UNAVAILABLE';
    await screen.findByText('inspection.browser.disconnected', {}, { timeout: 3500 });
    expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull();
    expect(warning).toBeVisible();

    live = { ...frame, id: 'post-login', sequence: frame.sequence + 1 };
    pageError = '';
    fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.refresh' }));
    const surface = await screen.findByRole('textbox', { name: 'inspection.browser.title' });
    await waitFor(() => expect(screen.queryByText('inspection.browser.auth.busy')).toBeNull());
    expect(screen.getByRole('button', { name: 'inspection.browser.release' })).toBeEnabled();
    fireEvent.load(screen.getByRole('img', { name: 'inspection.browser.snapshot' }));
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
    fireEvent.wheel(surface, { clientX: 80, clientY: 60, deltaY: 120 });
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          frameId: live.id,
          interaction: { type: 'wheel', x: 80, y: 60, deltaY: 120, leaseId, sequence: 1 }
        }),
        expect.anything()
      )
    );
    expect(commands.mock.calls.filter(([, request]) => request.action === 'take')).toHaveLength(1);
    pageError = 'WORKSPACE_BUSY';
    fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.refresh' }));
    expect(await screen.findByText('inspection.browser.auth.busy')).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull();
  }
);

it('restores the business tip when a queued checkpoint reports BUSY after the page view becomes unavailable', async () => {
  pendingRedirect(true);
  const control = vi.spyOn(RecordingPageSession.prototype, 'control');
  let finishView!: (reply: { error: string }) => void;
  const unavailable = new Promise<{ error: string }>(resolve => {
    finishView = resolve;
  });
  let live = frame;
  let gap = false;
  const view = vi
    .spyOn(http, 'apiMessagePostWithErrorEnvelope')
    .mockImplementation(() => (gap ? unavailable : Promise.resolve({ frame: live, inputSequence: 2 })));
  const commands = openRecorder(
    false,
    () => ({
      frame: gap ? null : snapshot,
      steps: [],
      leaseExpiresAt: Date.now() + 60000,
      ...(gap
        ? { recordingError: 'WORKSPACE_BUSY' }
        : { recordingAuthentication: { state: live === frame ? 'pending' : 'complete', afterStep: 0 } })
    }),
    linkedAccount
  );
  await screen.findByRole('button', { name: 'inspection.browser.recording.stop' });
  await screen.findByRole('textbox', { name: 'inspection.browser.title' });
  let finishCheckpoint!: () => void;
  const busy = new Promise<void>(resolve => {
    finishCheckpoint = resolve;
  });
  const command = commands.getMockImplementation()!;
  commands.mockImplementation(async (id, input) => {
    if (gap && input.action === 'frame') await busy;
    return command(id, input);
  });
  gap = true;
  fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.refresh' }));
  await waitFor(() => expect(view.mock.results.some(result => result.value === unavailable)).toBe(true));
  control.mockClear();
  await waitFor(() => expect(control).toHaveBeenCalledWith('frame', expect.any(Function)), { timeout: 3500 });
  act(() => finishView({ error: 'WORKSPACE_FRAME_UNAVAILABLE' }));
  await screen.findByText('inspection.browser.disconnected');
  expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull();
  act(finishCheckpoint);
  const warning = await screen.findByText('inspection.browser.auth.busy');
  expect(warning).toBeVisible();
  expect(document.querySelector('[data-recording-tip]')).toBeNull();

  live = { ...frame, id: 'post-login', sequence: frame.sequence + 1 };
  gap = false;
  await screen.findByRole('textbox', { name: 'inspection.browser.title' });
  await screen.findByText(fillKey + 'business', {}, { timeout: 3500 });
  await waitFor(() => {
    expect(warning).not.toBeInTheDocument();
    currentTip('business');
  });
  expect(commands.mock.calls.filter(([, input]) => input.action === 'take')).toHaveLength(1);
  expect(view.mock.calls.every(([, input]) => (input as { action: string }).action === 'view')).toBe(true);
});

it('keeps a refused Stop visible after fresh held page views and blocks input while Stop is pending', async () => {
  let live = frame;
  const post = vi
    .spyOn(http, 'apiMessagePostWithErrorEnvelope')
    .mockImplementation(() => Promise.resolve({ frame: live, inputSequence: 0 }));
  const commands = openRecorder();
  const stop = await screen.findByRole('button', { name: 'inspection.browser.recording.stop' });
  const surface = await screen.findByRole('textbox', { name: 'inspection.browser.title' });
  fireEvent.load(screen.getByRole('img', { name: 'inspection.browser.snapshot' }));
  const ordinaryCommand = commands.getMockImplementation()!;
  let refuse!: (reason: Error) => void;
  commands.mockImplementation((id, input) =>
    input.action === 'stop'
      ? new Promise((_, reject) => {
          refuse = reject;
        })
      : ordinaryCommand(id, input)
  );
  fireEvent.click(stop);
  await waitFor(() => expect(surface).toBeDisabled());
  fireEvent.keyDown(surface, { key: 'Tab' });
  act(() => refuse(new http.ApiMessageError('WORKSPACE_BUSY', { status: 409 })));
  const warning = await screen.findByText('inspection.browser.auth.busy');
  live = { ...frame, image: 'bmV4dA==', sequence: frame.sequence + 1 };
  fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.refresh' }));
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'inspection.browser.snapshot' })).toHaveAttribute(
      'src',
      'data:image/jpeg;base64,' + live.image
    )
  );
  expect(warning).toBeVisible();
  expect(post.mock.calls.some(([, request]) => (request as { action: string }).action === 'interact')).toBe(false);
  expect(commands.mock.calls.filter(([, request]) => request.action === 'stop')).toHaveLength(1);
});

it.each(['changed lease', 'missing command receipt', 'expired checkpoint', 'unconfirmed BUSY'])(
  'keeps a checkpoint warning on %s',
  async cause => {
    let live = frame;
    let reply: WorkspaceReply = { error: 'WORKSPACE_BUSY', frame: null, steps: [], leaseExpiresAt: null };
    if (cause === 'unconfirmed BUSY') reply = { error: 'WORKSPACE_BUSY' };
    vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockImplementation(() =>
      Promise.resolve({ frame: live, inputSequence: 0 })
    );
    const checkpoint = vi.fn((draft: RecordingDraft) => {
      if (reply.frame && cause === 'missing command receipt') delete draft.content.recording.lastCommandId;
      return reply;
    });
    openRecorder(false, checkpoint);
    const warning = await screen.findByText('inspection.browser.auth.busy', {}, { timeout: 3500 });
    if (cause === 'changed lease')
      live = {
        ...frame,
        sequence: frame.sequence + 1,
        id: 'replacement',
        leaseId: '99999999-9999-4999-8999-999999999999'
      };
    if (cause === 'unconfirmed BUSY') live = { ...frame, sequence: frame.sequence + 1 };
    fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.refresh' }));
    await screen.findByRole('textbox', { name: 'inspection.browser.title' });
    reply = {
      steps: [step],
      frame: snapshot,
      leaseExpiresAt: Date.now() + (cause === 'expired checkpoint' ? -1000 : 60000)
    };
    const previous = checkpoint.mock.calls.length;
    await waitFor(() => expect(checkpoint.mock.calls.length).toBeGreaterThan(previous), { timeout: 3500 });
    expect(warning).toBeVisible();
  }
);

it.each([404, 405, 501])('uses an ordinary snapshot when the older Manager has no page method (%i)', async status => {
  const post = vi
    .spyOn(http, 'apiMessagePostWithErrorEnvelope')
    .mockRejectedValue(new http.ApiMessageError('Request failed with status ' + status, { status }));
  const commands = openRecorder();
  await waitFor(() => expect(commands.mock.calls.map(([, v]) => v.action)).toEqual(['take', 'record', 'frame']));
  const image = await screen.findByRole('img', { name: 'inspection.browser.snapshot' });
  expect(image).toHaveAttribute('src', 'data:image/jpeg;base64,' + snapshot.image);
  expect(post).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'inspection.recorder.fill.choose' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull();
});

it('posts the ephemeral request through the same-origin authenticated and CSRF-protected transport', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ code: 0, data: { frame, inputSequence: 7 } }));
  document.cookie = 'hb_ui_csrf=operator-test; Path=/';
  try {
    const result = await recordingPageCommand(id, clientId, scope, { action: 'view' }, new AbortController().signal);
    expect(result.frame).toEqual(frame);
    expect(fetch).toHaveBeenCalledOnce();
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe('/api/inspection-workflows/recordings/' + id + '/page');
    expect(request).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(new Headers(request?.headers).get('X-HertzBeat-CSRF')).toBe('operator-test');
    expect(await new Response(request?.body).json()).toEqual({
      clientId,
      scope,
      id: expect.any(String),
      action: 'view'
    });
  } finally {
    document.cookie = 'hb_ui_csrf=; Max-Age=0; Path=/';
  }
});

it('keeps a real desktop descriptor on the Neko path without probing page control', async () => {
  const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope');
  openRecorder(true);
  expect(await screen.findByLabelText('Neko desktop')).toBeVisible();
  await screen.findByRole('button', { name: 'inspection.browser.recording.stop' });
  expect(post).not.toHaveBeenCalled();
  expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull();
});

it.each([
  new http.ApiMessageError('INSPECTION_ADMIN_REQUIRED', { status: 403 }),
  new http.ApiMessageError('WORKSPACE_NOT_FOUND', { status: 404 })
])('withholds both input paths when the held page is denied', async error => {
  vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockRejectedValue(error);
  const commands = openRecorder();
  await waitFor(() =>
    expect(
      screen.getByText(error.status === 403 ? 'inspection.browser.denied' : 'inspection.recorder.browserClosed')
    ).toBeVisible()
  );
  expect(screen.queryByRole('img', { name: 'inspection.browser.snapshot' })).toBeNull();
  expect(commands.mock.calls.map(([, v]) => v.action)).toEqual(['take']);
  expect(screen.queryByRole('button', { name: 'inspection.recorder.fill.action' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'inspection.recorder.fill.choose' })).toBeNull();
});

it('retains the optional live capability and sends only the leased fill request', async () => {
  const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope');
  const live = { ...frame, interactive: true as const, credentialFillSupported: true };
  post.mockResolvedValueOnce({ frame: live, inputSequence: 0 });
  expect(
    (await recordingPageCommand(id, clientId, scope, { action: 'view' }, new AbortController().signal)).frame
  ).toEqual(live);
  post.mockResolvedValueOnce({ filled: true });
  await fillRecordingCredential(id, clientId, 9, live);
  expect(post.mock.calls[1]?.slice(0, 2)).toEqual([
    '/api/inspection-workflows/recordings/' + id + '/credential/fill',
    {
      clientId,
      expectedRevision: 9,
      requestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
      frameId: live.id,
      leaseId
    }
  ]);
});
it.each([{}, { filled: false }, { filled: true, privateField: 'unexpected' }])(
  'requires an explicit fill receipt and never automatically retries',
  async receipt => {
    const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockResolvedValue(receipt);
    await expect(fillRecordingCredential(id, clientId, 4, frame)).rejects.toThrow('RECORDING_FILL_UNCONFIRMED');
    expect(post).toHaveBeenCalledOnce();
  }
);

const linkedAccount = {
  credentialRef: 'cred:00000000-0000-4000-8000-000000000001@1',
  credentialBindingRef: '',
  loginMode: 'ai' as const,
  readyText: 'Dashboard'
};
const fillKey = 'inspection.recorder.fill.';

function currentTip(step: string) {
  const tips = document.querySelectorAll<HTMLElement>('[data-recording-tip]');
  expect(tips).toHaveLength(1);
  expect(tips[0]).toHaveAttribute('data-recording-tip', step);
  return tips[0]!;
}

async function firstLoginAction(action: 'choose' | 'action') {
  const wait = { timeout: 3500 };
  await screen.findByRole('button', { name: 'inspection.browser.recording.stop' }, wait);
  const steps = within(screen.getByRole('region', { name: 'inspection.browser.recording.title' }));
  return steps.findByRole('button', { name: fillKey + action }, wait);
}

function savedAccountCatalog() {
  vi.spyOn(accounts, 'loadCredentials').mockResolvedValue({
    encryptionReady: true,
    items: [
      {
        id,
        version: 1,
        reference: linkedAccount.credentialRef,
        kind: 'WEB_LOGIN',
        targetOrigin: 'https://example.test',
        name: 'QA account',
        accountMask: 'q***',
        bindings: [],
        revoked: false,
        updatedAt: 1
      }
    ]
  });
}

it('guides an ordinary page through the first confirmed business action with a saved-account chooser still present', async () => {
  const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockResolvedValue({
    frame: { ...frame, credentialFillSupported: true },
    inputSequence: 0
  });
  pendingRedirect(true);
  let captured = false;
  openRecorder(false, draft => {
    if (captured) draft.content.recording.captureSteps = [step];
    return { frame: snapshot, steps: draft.content.recording.captureSteps };
  });
  const choose = await firstLoginAction('choose');
  await waitFor(() => currentTip('choose'));
  captured = true;
  await waitFor(() => currentTip('stop'), { timeout: 3500 });
  expect(choose).toBeVisible();
  expect(api.bindRecordingCredential).not.toHaveBeenCalled();
  expect(post.mock.calls.every(([, body]) => (body as { action: string }).action === 'view')).toBe(true);
});

it.each(['empty', 'ungranted', 'unavailable'])(
  'guides an actionable %s account list without submitting its next decision',
  async kind => {
    savedAccountCatalog();
    const load = vi.mocked(accounts.loadCredentials);
    pendingRedirect(true);
    const catalog = await load();
    load.mockResolvedValue({
      ...catalog,
      encryptionReady: kind !== 'unavailable',
      items: kind === 'ungranted' ? catalog.items.map(item => ({ ...item, targetOrigin: 'https://other.test' })) : []
    });
    const authorize = vi.spyOn(accounts, 'authorizeCredentialTarget');
    vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockResolvedValue({
      frame: { ...frame, credentialFillSupported: true },
      inputSequence: 0
    });
    openRecorder();
    fireEvent.click(await firstLoginAction('choose'));
    if (kind === 'unavailable') {
      await waitFor(() => expect(screen.getByRole('button', { name: 'credentials.create' })).toBeDisabled());
    } else if (kind === 'empty') {
      await waitFor(() => currentTip('create'));
      fireEvent.click(screen.getByRole('button', { name: 'credentials.create' }));
      await screen.findByRole('dialog');
    } else {
      const picker = await screen.findByRole('combobox', { name: 'inspection.credentialRef' });
      fireEvent.mouseDown(picker);
      fireEvent.click(await screen.findByText('QA account · q*** · v1'));
      await waitFor(() => currentTip('authorize'));
      fireEvent.click(screen.getByRole('button', { name: 'credentials.authorizeTarget' }));
      await screen.findByRole('button', { name: 'OK' });
    }
    expect(document.querySelector('[data-recording-tip]')).toBeNull();
    expect(authorize).not.toHaveBeenCalled();
    expect(api.bindRecordingCredential).not.toHaveBeenCalled();
  }
);

it('links a masked account at the left, explicitly fills, then waits for operator sign-in and capture', async () => {
  savedAccountCatalog();
  pendingRedirect(true);
  let capture: 'pending' | 'complete' = 'pending';
  const fills = vi.fn(() => Promise.resolve({ filled: true }));
  let savedRevision = 0;
  let latestRevisionAtFill = 0;
  const maskedViews = vi.fn();
  let businessAction = false;
  let sequence = 2;
  const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockImplementation((url, body) => {
    if (url.endsWith('/credential/fill')) {
      latestRevisionAtFill = savedRevision;
      return fills();
    }
    if ((body as { action: string }).action === 'interact') return Promise.resolve({ inputSequence: ++sequence });
    if (fills.mock.calls.length) {
      maskedViews();
      return Promise.resolve({ frame, inputSequence: sequence });
    }
    return Promise.resolve({ frame: { ...frame, credentialFillSupported: true }, inputSequence: sequence });
  });
  const commands = openRecorder(
    false,
    draft => {
      if (businessAction) draft.content.recording.captureSteps = [{ type: 'tap', target: 'Orders' }];
      return {
        frame: snapshot,
        steps: draft.content.recording.captureSteps,
        recordingAuthentication: { state: capture, afterStep: 0 }
      };
    },
    undefined,
    draft => {
      savedRevision = draft.revision;
    }
  );
  const left = within(screen.getByRole('region', { name: 'inspection.browser.recording.title' }));
  const choose = await firstLoginAction('choose');
  await waitFor(() => currentTip('choose'));
  fireEvent.click(within(currentTip('choose')).getByRole('button', { name: 'inspection.recorder.tips.skip' }));
  expect(document.querySelector('[data-recording-tip]')).toBeNull();
  fireEvent.click(left.getByRole('button', { name: 'inspection.recorder.tips.reopen' }));
  currentTip('choose');
  const guide = left.getByText(fillKey + 'guide').closest('details')!;
  expect(guide.open).toBe(false);
  fireEvent.click(left.getByText(fillKey + 'guide'));
  expect(guide.open).toBe(true);
  fireEvent.click(left.getByText(fillKey + 'guide'));
  expect(guide.open).toBe(false);
  fireEvent.click(choose);
  fireEvent.click(left.getByRole('button', { name: 'common.cancel' }));
  expect(api.bindRecordingCredential).not.toHaveBeenCalled();
  fireEvent.click(left.getByRole('button', { name: fillKey + 'choose' }));
  const picker = await left.findByRole('combobox', { name: 'inspection.credentialRef' });
  await waitFor(() => currentTip('account'));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.mouseDown(picker);
  fireEvent.click(await screen.findByText('QA account · q*** · v1'));
  await waitFor(() => currentTip('configure'));
  fireEvent.change(left.getByLabelText('credentials.login.readyText'), { target: { value: 'Dashboard' } });
  currentTip('link');
  fireEvent.click(left.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' }));
  const fill = await left.findByRole('button', { name: fillKey + 'action' });
  await waitFor(() => currentTip('fill'));
  expect(api.bindRecordingCredential).toHaveBeenCalledOnce();
  expect(fills).not.toHaveBeenCalled();
  fireEvent.click(fill);
  await left.findByText(fillKey + 'submit');
  expect(screen.getByRole('region', { name: 'inspection.browser.title' })).toContainElement(currentTip('submit'));
  expect(fills).toHaveBeenCalledOnce();
  expect(post.mock.calls.filter(([url]) => url.endsWith('/credential/fill'))[0]?.[1]).toEqual({
    clientId,
    expectedRevision: latestRevisionAtFill,
    requestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
    frameId: frame.id,
    leaseId
  });
  expect(post.mock.calls.every(([, body]) => (body as { action?: string }).action !== 'interact')).toBe(true);
  expect(commands.mock.calls.every(([, input]) => ['take', 'record', 'frame'].includes(input.action))).toBe(true);
  await waitFor(() => expect(maskedViews).toHaveBeenCalled());
  expect(left.getByText(fillKey + 'submit')).toBeVisible();
  expect(left.queryByRole('button', { name: fillKey + 'action', hidden: true })).toBeNull();
  expect(left.queryByText(fillKey + 'business')).toBeNull();
  const surface = screen.getByRole('textbox', { name: 'inspection.browser.title' });
  fireEvent.load(screen.getByRole('img', { name: 'inspection.browser.snapshot' }));
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600));
  fireEvent.click(surface, { clientX: 45, clientY: 40 });
  await waitFor(() => expect(sequence).toBe(4));
  capture = 'complete';
  await left.findByText(fillKey + 'business', {}, { timeout: 3500 });
  currentTip('business');
  expect(left.queryByRole('button', { name: fillKey + 'action' })).toBeNull();
  expect(left.queryByText('Orders')).toBeNull();
  fireEvent.click(surface, { clientX: 128, clientY: 76 });
  await waitFor(() => expect(sequence).toBe(6));
  businessAction = true;
  expect(await left.findByText('Orders', {}, { timeout: 3500 })).toBeVisible();
  currentTip('stop');
  expect(fills).toHaveBeenCalledOnce();
});
it('keeps a linked account after an uncertain fill and retries only on an explicit click', async () => {
  pendingRedirect(true);
  const fills = vi
    .fn<(body: unknown) => Promise<{ filled: true }>>()
    .mockRejectedValueOnce(new Error('Disconnected'))
    .mockResolvedValueOnce({ filled: true });
  vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockImplementation((url, body) => {
    if (url.endsWith('/credential/fill')) return fills(body);
    return Promise.resolve({ frame: { ...frame, credentialFillSupported: true }, inputSequence: 0 });
  });
  openRecorder(false, () => ({ frame: snapshot }), linkedAccount);
  const button = await firstLoginAction('action');
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText(fillKey + 'UNCONFIRMED');
  expect(fills).toHaveBeenCalledOnce();
  expect(document.querySelector('[data-recording-tip]')).toBeNull();
  expect(api.bindRecordingCredential).not.toHaveBeenCalled();
  expect(screen.queryByText(fillKey + 'submit')).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', { name: fillKey + 'action' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: fillKey + 'action' }));
  await screen.findByText(fillKey + 'submit');
  expect(fills).toHaveBeenCalledTimes(2);
  const requests = fills.mock.calls.map(([body]) => (body as { requestId: string }).requestId);
  expect(new Set(requests).size).toBe(2);
});

it.each([
  ['RECORDING_FILL_FORM_UNAVAILABLE', fillKey + 'FORM_UNAVAILABLE'],
  ['RECORDING_FILL_NOT_EMPTY', fillKey + 'NOT_EMPTY'],
  ['RECORDING_FILL_UNAVAILABLE', fillKey + 'UNAVAILABLE'],
  ['RECORDING_FILL_STALE', fillKey + 'STALE'],
  ['RECORDING_FILL_UNCONFIRMED', fillKey + 'UNCONFIRMED'],
  ['CREDENTIAL_TARGET_MISMATCH', 'credentials.errors.CREDENTIAL_TARGET_MISMATCH']
])('keeps a refused fill actionable without claiming login or resending for %s', async (code, message) => {
  const fill = vi.fn<() => Promise<never>>().mockRejectedValue(new http.ApiMessageError(code, { status: 409 }));
  vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockImplementation(url =>
    url.endsWith('/credential/fill')
      ? fill()
      : Promise.resolve({ frame: { ...frame, credentialFillSupported: true }, inputSequence: 0 })
  );
  openRecorder(false, () => ({ frame: snapshot }), linkedAccount);
  fireEvent.click(await firstLoginAction('action'));
  await screen.findByText(message);
  expect(screen.getByText(fillKey + 'linked')).toBeVisible();
  expect(screen.getByRole('button', { name: fillKey + 'action' })).toBeEnabled();
  expect(screen.queryByText(fillKey + 'submit')).toBeNull();
  expect(screen.queryByText(fillKey + 'business')).toBeNull();
  expect(fill).toHaveBeenCalledOnce();
  expect(api.bindRecordingCredential).not.toHaveBeenCalled();
});

it('continues business recording from a completed saved login boundary when a poll omits login progress', async () => {
  const post = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockResolvedValue({ frame, inputSequence: 0 });
  openRecorder(
    false,
    draft => {
      draft.content.recording.authentication!.state = 'complete';
      return { frame: snapshot };
    },
    linkedAccount
  );
  await screen.findByText(fillKey + 'business', {}, { timeout: 3500 });
  expect(screen.queryByRole('button', { name: fillKey + 'action' })).toBeNull();
  expect(post.mock.calls.every(([url]) => url.endsWith('/page'))).toBe(true);
});

function changingSignInPage(linked?: RecordingCredentialInput) {
  const view = { frame: { ...frame, credentialFillSupported: true }, stale: false, foreign: false };
  const fill = vi.fn(() => Promise.resolve({ filled: true }));
  vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockImplementation(url => {
    if (url.endsWith('/credential/fill')) return fill();
    return Promise.resolve(view.stale ? { error: 'WORKSPACE_STALE_FRAME' } : { frame: view.frame, inputSequence: 0 });
  });
  const boundary = {
    state: 'pending' as const,
    origin: new URL(loginOrigin).origin,
    documentId: 'another-document',
    afterStep: 0
  };
  openRecorder(false, () => ({ frame: snapshot, recordingBoundary: view.foreign ? boundary : undefined }), linked);
  const left = within(screen.getByRole('region', { name: 'inspection.browser.recording.title' }));
  return { view, fill, left };
}

async function chooseAccount() {
  fireEvent.click(await firstLoginAction('choose'));
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'inspection.credentialRef' }));
  fireEvent.click(await screen.findByText('QA account · q*** · v1'));
  const ready = screen.getByLabelText('credentials.login.readyText');
  fireEvent.change(ready, { target: { value: 'Account overview' } });
  const link = screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' });
  return { ready, link };
}

it('keeps the unfinished account form through a stale frame and waits for explicit linking on recovery', async () => {
  savedAccountCatalog();
  const { view, fill, left } = changingSignInPage();
  const { ready, link } = await chooseAccount();
  expect(link).toBeEnabled();
  view.stale = true;
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull());
  expect(ready).toBeVisible();
  expect(ready).toHaveValue('Account overview');
  expect(left.getByText('QA account · q*** · v1')).toBeVisible();
  expect(link).toBeDisabled();
  fireEvent.change(ready, { target: { value: 'Order history' } });
  fireEvent.submit(link.closest('form')!);
  expect(api.bindRecordingCredential).not.toHaveBeenCalled();
  view.stale = false;
  view.frame = { ...view.frame, id: 'recovered-viewport', credentialFillSupported: false };
  await screen.findByRole('textbox', { name: 'inspection.browser.title' });
  expect(ready).toBeVisible();
  expect(link).toBeDisabled();
  view.frame = { ...view.frame, credentialFillSupported: true };
  await waitFor(() => expect(link).toBeEnabled());
  expect(ready).toHaveValue('Order history');
  expect(api.bindRecordingCredential).not.toHaveBeenCalled();
  fireEvent.click(link);
  await left.findByRole('button', { name: fillKey + 'action' });
  expect(api.bindRecordingCredential).toHaveBeenCalledExactlyOnceWith(
    id,
    expect.objectContaining({ readyText: 'Order history', credentialRef: linkedAccount.credentialRef })
  );
  expect(fill).not.toHaveBeenCalled();
});

it('can open and edit the account chooser during a temporary gap without sending any credential command', async () => {
  savedAccountCatalog();
  const { view, fill } = changingSignInPage();
  const choose = await firstLoginAction('choose');
  view.stale = true;
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull());
  expect(choose).toBeEnabled();
  const { ready, link } = await chooseAccount();
  expect(ready).toHaveValue('Account overview');
  expect(link).toBeDisabled();
  expect(api.bindRecordingCredential).not.toHaveBeenCalled();
  expect(fill).not.toHaveBeenCalled();
});

it.each(['lease', 'origin'])('discards the unfinished account selection on a confirmed change of %s', async change => {
  savedAccountCatalog();
  const { view, fill, left } = changingSignInPage();
  const { link } = await chooseAccount();
  if (change === 'origin') view.foreign = true;
  else view.frame = { ...view.frame, leaseId: '55555555-5555-4555-8555-555555555555' };
  await waitFor(() => expect(link).not.toBeInTheDocument(), { timeout: 3500 });
  if (change === 'origin') {
    expect(left.queryByRole('button', { name: fillKey + 'choose' })).toBeNull();
    view.frame = { ...view.frame, credentialFillSupported: false };
    view.foreign = false;
    await waitFor(
      () => expect(screen.queryByRole('button', { name: 'inspection.recorder.capture.allow' })).toBeNull(),
      { timeout: 3500 }
    );
    expect(left.queryByRole('button', { name: fillKey + 'choose' })).toBeNull();
    view.frame = { ...view.frame, credentialFillSupported: true };
  }
  fireEvent.click(await left.findByRole('button', { name: fillKey + 'choose' }, { timeout: 3500 }));
  expect(left.getByLabelText('credentials.login.readyText')).toHaveValue('');
  expect(left.queryByText('QA account · q*** · v1')).toBeNull();
  expect(left.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' })).toBeDisabled();
  expect(api.bindRecordingCredential).not.toHaveBeenCalled();
  expect(fill).not.toHaveBeenCalled();
});

it.each(['document', 'lease'])('invalidates a confirmed fill on a new %s after a temporary gap', async change => {
  const { view, left, fill } = changingSignInPage(linkedAccount);
  fireEvent.click(await firstLoginAction('action'));
  await left.findByText(fillKey + 'submit');
  view.stale = true;
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'inspection.browser.title' })).toBeNull());
  const unavailable = left.getByRole('button', { name: fillKey + 'action' });
  expect(unavailable).toBeDisabled();
  fireEvent.click(unavailable);
  view.stale = false;
  await left.findByText(fillKey + 'submit');
  if (change === 'document') view.frame = { ...view.frame, id: 'another-document' };
  else view.frame = { ...view.frame, leaseId: '55555555-5555-4555-8555-555555555555' };
  await left.findByText(fillKey + 'linked');
  expect(left.queryByText(fillKey + 'submit')).toBeNull();
  expect(left.getByRole('button', { name: fillKey + 'action' })).toBeEnabled();
  expect(fill).toHaveBeenCalledOnce();
  expect(api.bindRecordingCredential).not.toHaveBeenCalled();
});
