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
import 'reflect-metadata';
import { App, ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import * as http from '@/core/http/http-client';
import zhCN from '@/assets/i18n/zh-cn.json';
import type { DirectRecordingStart, recordingCommand } from '../api/recording-workspace-api';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
import { readRecordingSources, rememberRecordingSource } from '../controller/recording-source-history';
import type { EditorContent } from '../model/editor-checkpoint';
import { prepareRecordingReturn } from '../model/recording-return';
import { recordingSourceKey, type RecordingDraft } from '../model/recording-workspace';
import { workspaceOwner } from '../model/workspace-authoring';
import { WorkflowEditorPage } from './workflow-editor-page';

const api = vi.hoisted(() => ({
  checkpoint: vi.fn(),
  save: vi.fn(),
  recording: vi.fn(),
  acknowledge: vi.fn(),
  executors: vi.fn(),
  start: vi.fn(),
  trial: vi.fn(),
  review: vi.fn(),
  futureReview: vi.fn(),
  saveWorkflow: vi.fn(),
  profiles: vi.fn(),
  canvas: vi.fn()
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({
    session: { authenticated: true, roles: ['ADMIN'], username: 'operator', workspaceId: 'fixture' },
    loading: false
  })
}));
vi.mock('../api/editor-checkpoint-api', () => ({
  loadEditorCheckpoint: api.checkpoint,
  saveEditorCheckpoint: api.save
}));
vi.mock('../api/recording-workspace-api', async original => ({
  ...(await original<typeof import('../api/recording-workspace-api')>()),
  loadRecording: api.recording,
  acknowledgeRecording: api.acknowledge,
  loadRecordingExecutors: api.executors,
  startDirectRecording: api.start
}));
vi.mock('../api/workflow-authorization-api', () => ({
  reviewWorkflowStart: api.review,
  reviewWorkflowAuthorization: api.futureReview
}));
vi.mock('../api/workflow-api', () => ({
  saveWorkflow: api.saveWorkflow,
  trialWorkflow: api.trial,
  loadWorkflowRuns: () => Promise.resolve([]),
  loadWorkflowRun: (id: string) =>
    Promise.resolve({ id, workflowRef: 'trial@1', status: 'FAILED', snapshotJson: '{}' }),
  loadWorkflowActions: () => Promise.resolve([])
}));
vi.mock('../api/workflow-report-api', () => ({
  loadRunTrajectory: () => Promise.resolve({ name: 'Shop checkout', checks: [], deliveries: [], counts: {} }),
  loadRunEvents: () => Promise.resolve([])
}));
vi.mock('@/features/model-center/selection', () => ({ useModelProfileSelection: api.profiles }));
vi.mock('../flowgram/flowgram-plan-canvas', () => ({ FlowgramPlanCanvas: api.canvas }));

const sourceId = '11111111-1111-4111-8111-111111111111';
const recordingId = '22222222-2222-4222-8222-222222222222';
const receipt = '33333333-3333-4333-8333-333333333333';
const origin = 'https://shop.example.test';
function source() {
  const canvas = createDefaultPlanWorkflow();
  Object.assign(canvas.nodes[0]!.data, { targetUrl: origin, runTimeoutMs: 144000 });
  Object.assign(canvas.nodes[2]!.data, {
    prompt: 'Check the receipt',
    extractionPrompt: 'Read order ID',
    modelProfile: 'vision@2'
  });
  return { name: 'Shop checkout', canvas, nodeId: '', viewport: { zoom: 0.8, scrollX: 12, scrollY: 80 } };
}
function checkpoint(content: EditorContent, id = sourceId) {
  return {
    id,
    revision: 1,
    workflowId: null,
    editorSessionId: sourceId,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify(content)
  };
}
function mount(query: string, content: EditorContent = source(), reactStrictMode = false) {
  api.checkpoint.mockImplementation((id: string) => Promise.resolve(checkpoint(content, id)));
  const router = createMemoryRouter([{ path: '/inspections/new', element: <WorkflowEditorPage /> }], {
    initialEntries: ['/inspections/new?' + query]
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <App>
          <RouterProvider router={router} />
        </App>
      </ConfigProvider>
    </QueryClientProvider>,
    { reactStrictMode }
  );
  return router;
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  api.profiles.mockReturnValue({ failed: false, options: [{ value: 'vision@2', label: 'Test vision profile' }] });
  api.canvas.mockReturnValue(<div>FlowGram</div>);
  api.save.mockImplementation(({ content }: { content: EditorContent }) =>
    Promise.resolve(checkpoint(content, crypto.randomUUID()))
  );
});
afterEach(cleanup);

function recordingTransport(loseFirstResponse: boolean) {
  const creates: DirectRecordingStart[] = [];
  const claims: { expectedRevision: number; clientId: string }[] = [];
  const commands: Parameters<typeof recordingCommand>[1][] = [];
  const views: unknown[] = [];
  const base = '/api/inspection-workflows/recordings';
  const resource = `${base}/${recordingId}`;
  let revision = 4;
  const document = () => ({
    id: recordingId,
    revision,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({
      ...source(),
      recording: {
        runId: sourceId,
        sourceCheckpointId: receipt,
        sourceRevision: 1,
        scope: 'root',
        phase: commands.some(c => c.action === 'record') ? 'recording' : 'idle',
        steps: [],
        captureSteps: [],
        targetNodeId: '',
        direct: {
          state: 'started',
          targetUrl: origin,
          collectorIdentity: 'collector',
          initialClaim: claims.length === 0
        }
      }
    })
  });
  const ok = (data: unknown) => Promise.resolve(Response.json({ code: 0, data }));
  const frame = {
    id: 'live-page',
    image: 'AA==',
    width: 200,
    height: 100,
    interactive: true,
    sequence: 1,
    leaseId: crypto.randomUUID()
  };
  let admitView!: () => void;
  const admission = new Promise<void>(resolve => {
    admitView = resolve;
  });
  const transport = vi.spyOn(http, 'apiFetch').mockImplementation((path, init) => {
    if (path === resource) return ok(document());
    if (path === resource + '/scopes') return ok(['root']);
    if (init?.method !== 'POST' || typeof init.body !== 'string') throw new Error('Expected a JSON POST');
    const body: unknown = JSON.parse(init.body);
    if (path === resource + '/page') {
      views.push(body);
      return admission.then(() => ok({ frame, inputSequence: 0 }));
    }
    if (path === base + '/direct') {
      creates.push(body as DirectRecordingStart);
      if (loseFirstResponse && creates.length === 1) return Promise.reject(new Error('Lost create response'));
      return ok(document());
    }
    if (path === resource + '/claim') {
      claims.push(body as (typeof claims)[number]);
      revision++;
      return ok(document());
    }
    if (path === resource + '/commands') {
      commands.push(body as (typeof commands)[number]);
      revision++;
      const recordingBoundary = { state: 'pending', origin, documentId: 'fixture-doc', afterStep: 0 };
      return ok({ draft: document(), reply: { frame: null, recordingBoundary } });
    }
    throw new Error('Unexpected fixture request');
  });
  onTestFinished(() => transport.mockRestore());
  return { creates, claims, commands, views, admitView };
}

it.each([false, true])('claims and records with the writer for this editor visit (retry: %s)', async retry => {
  const real = await vi.importActual<typeof import('../api/recording-workspace-api')>('../api/recording-workspace-api');
  api.start.mockImplementation(real.startDirectRecording);
  api.recording.mockImplementation(real.loadRecording);
  api.executors.mockResolvedValue([{ collectorIdentity: 'collector', ready: true }]);
  onTestFinished(() => {
    api.start.mockReset();
    api.recording.mockReset();
  });
  const { creates, claims, commands, views, admitView } = recordingTransport(retry);
  const router = mount('mode=record', source(), true);
  const dialog = await screen.findByRole('dialog');
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'inspection.recorder.direct.target' }), {
    target: { value: origin }
  });
  const start = within(dialog).getByRole('button', { name: 'inspection.recorder.direct.start' });
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  if (retry) fireEvent.click(await within(dialog).findByRole('button', { name: 'inspection.recorder.direct.retry' }));
  await waitFor(() => expect(views).not.toHaveLength(0), { timeout: 5000 });
  expect(views[0]).toMatchObject({ action: 'view', scope: 'root', clientId: claims[0]!.clientId });
  expect(commands.map(c => c.action)).toEqual(['take']);
  admitView();
  await waitFor(() => expect(commands.some(c => c.action === 'record')).toBe(true));
  fireEvent.click(await screen.findByRole('button', { name: 'inspection.recorder.capture.allow' }));
  await waitFor(() =>
    expect(commands.find(c => c.action === 'captureOrigin')).toMatchObject({ origin, documentId: 'fixture-doc' })
  );
  const submitted: EditorContent = JSON.parse(creates[0]!.editorJson);
  const ready = submitted.canvas.nodes.find(node => node.type === 'pageReady');
  expect(ready?.data).toMatchObject({ readySelector: 'body', timeoutMs: 30000 });
  const { clientId, ...durable } = creates[0]!;
  expect(typeof clientId).toBe('string');
  expect(claims).toHaveLength(1);
  expect(claims[0]!.expectedRevision).toBe(4);
  expect(claims[0]!.clientId === clientId).toBe(!retry);
  expect(commands.every(c => c.clientId === claims[0]!.clientId)).toBe(true);
  if (retry) expect(creates.slice(1)).toEqual([durable]);
  expect(JSON.stringify([router.state.location, localStorage, sessionStorage]).includes(clientId!)).toBe(false);
  await act(() => router.navigate(-1));
  await act(() => router.navigate(1));
  const takeover = await screen.findByRole('button', { name: 'inspection.recorder.claim' });
  expect(claims).toHaveLength(1);
  fireEvent.click(takeover);
  await waitFor(() => expect(claims).toHaveLength(2));
  expect(claims[1]!.clientId === claims[0]!.clientId).toBe(false);
});

function reviewedReturn(before: EditorContent) {
  const returned: RecordingDraft = {
    ...checkpoint(before),
    id: recordingId,
    content: {
      ...structuredClone(before),
      recording: {
        sourceCheckpointId: sourceId,
        sourceRevision: 1,
        runId: sourceId,
        scope: 'direct-recording',
        phase: 'returned',
        originAware: true,
        sourceReplayProfile: 'strict',
        targetNodeId: 'plan-check',
        returnId: receipt,
        captureSteps: [],
        steps: [
          {
            type: 'tap',
            target: 'Add element',
            sourceOrigin: origin,
            locator: { kind: 'role', role: 'button', name: 'Add element', frames: [{ kind: 'id', name: 'shop' }] }
          }
        ]
      }
    }
  };
  returned.content.canvas.nodes[0]!.data.replayProfile = 'authorized-site-v1';
  return returned;
}

it.each([false, true])(
  'returns to the same editor after an interrupted direct start (author edit: %s)',
  async edited => {
    api.executors.mockResolvedValue([{ collectorIdentity: 'main', ready: true }]);
    api.start.mockImplementationOnce((input: DirectRecordingStart) => {
      const source = JSON.parse(input.editorJson) as EditorContent;
      const returned = reviewedReturn(source);
      returned.content.recording.direct = { state: 'closed', collectorIdentity: 'main', targetUrl: input.targetUrl };
      const field = { target: 'Notes', sourceOrigin: origin, locator: { kind: 'label', name: 'Notes' } } as const;
      returned.content.recording.steps.push({ ...field, type: 'tap' }, { ...field, type: 'input', value: 'Edited42' });
      api.recording.mockResolvedValue(returned);
      api.acknowledge.mockResolvedValue({
        ...returned,
        content: { ...returned.content, recording: { ...returned.content.recording, phase: 'imported' } }
      });
      return Promise.resolve({
        ...returned,
        content: {
          ...source,
          recording: {
            ...returned.content.recording,
            direct: { ...returned.content.recording.direct, state: 'interrupted' },
            phase: 'interrupted',
            steps: [],
            returnId: undefined,
            errorCode: 'BROWSER_DOMAIN_START_FAILED'
          }
        }
      });
    });
    const router = mount('mode=record');
    const entry = within(await screen.findByRole('dialog'));
    fireEvent.change(entry.getByRole('textbox', { name: 'inspection.recorder.direct.target' }), {
      target: { value: origin }
    });
    const start = entry.getByRole('button', { name: 'inspection.recorder.direct.start' });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    fireEvent.click(await entry.findByRole('button', { name: 'inspection.recorder.reopenTab' }));
    const steps = within(await screen.findByRole('region', { name: 'inspection.browser.recording.title' }));
    fireEvent.click(await steps.findByRole('button', { name: 'inspection.recorder.openCanvas' }));
    expect(router.state.location.search).toBe('?mode=record');
    const name = screen.getByRole('textbox', { name: 'inspection.workspace.name' });
    if (edited) fireEvent.change(name, { target: { value: 'Author edit' } });
    fireEvent.click(await screen.findByRole('button', { name: 'inspection.recorder.reviewReturn' }));
    const insert = await screen.findByRole('button', { name: 'inspection.browser.recording.insert' });
    const review = within(insert.closest<HTMLElement>('[role=dialog]')!);
    fireEvent.click(insert);
    if (edited) {
      expect(await review.findByText('inspection.authoring.conflict')).toBeInTheDocument();
      expect(name).toHaveValue('Author edit');
      expect(api.save).not.toHaveBeenCalled();
      expect(api.acknowledge).not.toHaveBeenCalled();
    } else {
      await waitFor(() => {
        expect(review.queryByText('inspection.authoring.conflict')).not.toBeInTheDocument();
        expect(api.acknowledge).toHaveBeenCalledOnce();
      });
      const saved = api.save.mock.calls[0]![0].content as EditorContent;
      expect(saved.canvas.nodes.find(node => node.id === 'recording-' + receipt)?.data.operations).toMatchObject([
        { kind: 'tap' },
        { kind: 'tap' },
        { kind: 'input', value: 'Edited42' }
      ]);
      fireEvent.click(await screen.findByRole('button', { name: 'inspection.browser.recording.undo' }));
      expect(
        screen.queryByRole('button', { name: /inspection.recorder.action.tap.*Add element/ })
      ).not.toBeInTheDocument();
      expect(name).toHaveValue(saved.name);
      expect(api.acknowledge).toHaveBeenCalledOnce();
    }
    expect(api.start).toHaveBeenCalledOnce();
  }
);

it('shows the linked login before importing a recording with no business steps, then offers Try draft', async () => {
  const before = source();
  before.canvas.nodes.find(node => node.type === 'pageReady')!.data.readySelector = 'body';
  const draft = reviewedReturn(before);
  const recording = draft.content.recording;
  recording.reviewAssertion = { type: 'assertText', target: 'Order history' };
  recording.authentication = {
    afterStep: recording.steps.length,
    state: 'configured',
    credentialRef: 'cred:' + sourceId + '@1',
    credentialBindingRef: 'grant:' + recordingId,
    loginMode: 'manual',
    usernameLabel: 'Fixture account field',
    passwordLabel: 'Fixture password field',
    submitLabel: 'Sign in',
    readyText: 'Orders dashboard'
  };
  api.recording.mockResolvedValue(draft);
  api.acknowledge.mockResolvedValue({
    ...draft,
    content: { ...draft.content, recording: { ...recording, phase: 'imported' } }
  });
  mount('checkpoint=' + sourceId + '&recording=' + recordingId, before);
  const review = await screen.findByRole('button', { name: 'inspection.recorder.reviewReturn' });
  expect(review).toHaveClass('ant-btn-primary');
  expect(screen.getByRole('button', { name: 'inspection.workflow.trialRun' })).not.toHaveClass('ant-btn-primary');
  fireEvent.click(review);
  const modal = await screen.findByRole('dialog');
  const dialog = within(modal);
  await waitFor(() =>
    expect(dialog.getByText('inspection.recorder.authentication.credentialConfigured')).toBeVisible()
  );
  expect(dialog.getByText('credentials.login.manual')).toBeVisible();
  expect(modal).toHaveTextContent('Orders dashboard');
  expect(dialog.getByText('Order history')).toBeVisible();
  expect(dialog.getByText('inspection.recorder.authentication.noBusinessSteps')).toBeVisible();
  for (const hidden of ['Add element', 'cred:', 'grant:', 'Fixture password field']) {
    expect(modal.innerHTML).not.toContain(hidden);
  }
  expect(api.save).not.toHaveBeenCalled();
  expect(api.acknowledge).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'inspection.browser.recording.insert' }));
  const login = await screen.findByRole('button', { name: /inspection.node.signIn/ });
  expect(login).toHaveTextContent('inspection.recorder.authentication.credentialConfigured');
  const trial = screen.getByRole('button', { name: 'inspection.workflow.trialRun' });
  await waitFor(() =>
    expect(document.querySelector('[data-recording-tip]')).toHaveAttribute('data-recording-tip', 'trial')
  );
  expect(trial.parentElement?.querySelectorAll(':scope > button')).toHaveLength(1);
  expect(trial.parentElement).toContainElement(document.querySelector<HTMLElement>('[data-recording-tip]'));
  expect(trial).toBeEnabled();
  expect(trial).toHaveClass('ant-btn-primary');
  const saved = api.save.mock.calls[0]![0].content as EditorContent;
  expect(saved.canvas.nodes.find(node => node.type === 'signIn')?.data).toMatchObject({
    credentialRef: recording.authentication.credentialRef,
    readyText: recording.authentication.readyText
  });
  expect(saved.canvas.nodes).toHaveLength(before.canvas.nodes.length + 1);
  expect(api.acknowledge).toHaveBeenCalledOnce();
  expect(api.start).not.toHaveBeenCalled();
  expect(api.review).not.toHaveBeenCalled();
  expect(api.trial).not.toHaveBeenCalled();
});

it('keeps practice trial disabled until the reviewed recording is acknowledged and imported', async () => {
  const before = source();
  const url = 'http://practice.hertzbeat.invalid/en-us/';
  before.canvas.nodes[0]!.data.targetUrl = url;
  before.canvas.nodes[1]!.data.readySelector = 'body';
  const returned = reviewedReturn(before);
  const recording = returned.content.recording;
  recording.direct = { state: 'closed', targetUrl: url, collectorIdentity: 'fixture' };
  recording.steps[0]!.sourceOrigin = new URL(url).origin;
  recording.reviewAssertion = { type: 'assertText', target: 'edge-gateway' };
  api.recording.mockResolvedValue(returned);
  api.acknowledge.mockImplementation((_id, _receipt, id: string) =>
    Promise.resolve({
      ...returned,
      content: { ...returned.content, recording: { ...recording, phase: 'imported', importedCheckpointId: id } }
    })
  );
  mount('checkpoint=' + sourceId + '&recording=' + recordingId, before);
  const review = await screen.findByRole('button', { name: 'inspection.practice.review' });
  const trial = screen.getByRole('button', { name: 'inspection.workflow.trialRun' });
  expect(trial).toBeDisabled();
  await act(async () => {
    await import('antd/es/tour/index.js');
  });
  await waitFor(() => {
    expect(screen.getByText('inspection.practice.reviewHelp')).toBeVisible();
    expect(review).toHaveAttribute('data-practice-tour-active', 'review');
  });
  fireEvent.click(trial);
  expect(api.review).not.toHaveBeenCalled();
  expect(api.trial).not.toHaveBeenCalled();
  fireEvent.click(review);
  const insert = within(await screen.findByRole('dialog')).getByRole('button', {
    name: 'inspection.browser.recording.insert'
  });
  await waitFor(() => expect(insert).toHaveAttribute('data-practice-tour-active', 'import'));
  expect(document.querySelectorAll('[data-practice-tour]')).toHaveLength(1);
  expect(api.acknowledge).not.toHaveBeenCalled();
  fireEvent.click(insert);
  await waitFor(() => expect(trial).toBeEnabled());
  expect(api.acknowledge).toHaveBeenCalledOnce();
  await waitFor(() => {
    expect(screen.getByText('inspection.practice.trial')).toBeVisible();
    expect(trial).toHaveAttribute('data-practice-tour-active', 'trial');
  });
  expect(document.querySelector('[data-recording-tip]')).toBeNull();
  expect(api.trial).not.toHaveBeenCalled();
});

function retainedPracticeRecordings(latest: 'pending' | 'imported' = 'pending') {
  const before = source();
  const url = 'http://practice.hertzbeat.invalid/zh-cn/';
  const { title, siteFields } = zhCN.inspection.practice;
  before.name = title;
  before.canvas.nodes[0]!.data.targetUrl = url;
  before.canvas.nodes[1]!.data.readySelector = 'body';
  const earlier = reviewedReturn(before);
  const recording = earlier.content.recording;
  recording.direct = { state: 'closed', targetUrl: url, collectorIdentity: 'fixture' };
  recording.steps = [
    {
      type: 'tap',
      target: siteFields.readyText,
      sourceOrigin: new URL(url).origin,
      locator: { kind: 'role', role: 'link', name: siteFields.readyText }
    }
  ];
  recording.reviewAssertion = { type: 'assertText', target: 'edge-gateway' };
  recording.authentication = {
    state: 'complete',
    afterStep: 0,
    credentialRef: 'cred:' + sourceId + '@1',
    credentialBindingRef: 'grant:' + recordingId,
    loginMode: 'manual',
    ...siteFields
  };
  const later = structuredClone(earlier);
  later.id = crypto.randomUUID();
  Object.assign(later.content.recording, {
    runId: crypto.randomUUID(),
    sourceCheckpointId: crypto.randomUUID(),
    returnId: crypto.randomUUID()
  });
  const imported = prepareRecordingReturn(earlier, before, 0).after;
  recording.phase = 'imported';
  recording.importedCheckpointId = crypto.randomUUID();
  const key = recordingSourceKey(workspaceOwner({ workspaceId: 'fixture', username: 'operator' }));
  for (const draft of latest === 'pending' ? [earlier, later] : [later, earlier]) {
    rememberRecordingSource(key, draft.id, draft.content.recording.runId);
  }
  api.recording.mockImplementation((id: string) => {
    if (id === earlier.id) return Promise.resolve(earlier);
    if (id === later.id) return Promise.resolve(later);
    return Promise.reject(new Error('Unexpected recording'));
  });
  return { earlier, later, key, before, imported: { ...imported, nodeId: '' } };
}

it.each(['refresh', 'back from trajectory'])(
  'keeps the imported practice trial usable with a later pending exercise on %s',
  async entry => {
    const { imported, key, later } = retainedPracticeRecordings();
    const history = readRecordingSources(key);
    const trialOwner = crypto.randomUUID();
    const query = 'checkpoint=' + crypto.randomUUID() + '&trial=' + trialOwner;
    api.review.mockResolvedValue({ reviewId: 'approved', roots: [{}], expiresAt: Date.now() + 60000 });
    api.trial.mockResolvedValue({ id: 'next-trial', workflowId: trialOwner });
    mount(query + (entry === 'refresh' ? '' : '&run=previous-trial'), imported);
    if (entry !== 'refresh') {
      fireEvent.click(await screen.findByRole('button', { name: 'inspection.execution.backEdit' }));
    }
    await screen.findByRole('button', { name: /inspection.node.signIn/ });
    expect(await screen.findByRole('button', { name: /inspection.recorder.action.tap/ })).toHaveTextContent(
      zhCN.inspection.practice.siteFields.readyText
    );
    expect(screen.getByRole('button', { name: /edge-gateway/ })).toBeVisible();
    expect(screen.getByRole('button', { name: 'inspection.recorder.retainedRecordings' })).toBeEnabled();
    expect(readRecordingSources(key)).toEqual(history);
    expect(localStorage.getItem(key)).toBe(later.id);
    const trial = screen.getByRole('button', { name: 'inspection.workflow.trialRun' });
    expect(trial).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'inspection.practice.review' })).toBeNull();
    fireEvent.click(trial);
    await waitFor(() => expect(api.trial).toHaveBeenCalledOnce());
    expect(api.acknowledge).not.toHaveBeenCalled();
  }
);

it.each(['pending', 'unrelated import', 'matching import'] as const)(
  'uses only the matching import for future authorization on a trial checkpoint (latest %s)',
  async latest => {
    const matching = latest === 'matching import';
    const { earlier, later, imported } = retainedPracticeRecordings(matching ? 'imported' : 'pending');
    if (latest === 'unrelated import') {
      later.content.recording.phase = 'imported';
      later.content.recording.importedCheckpointId = crypto.randomUUID();
    }
    const trialOwner = crypto.randomUUID();
    api.saveWorkflow.mockImplementation((name: string, definition: unknown) =>
      Promise.resolve({
        id: trialOwner,
        name,
        definitionJson: JSON.stringify(definition),
        draftVersion: 1,
        publishedVersion: 0
      })
    );
    api.futureReview.mockResolvedValue({ draftVersion: 1, entries: [], expiresAt: Date.now() + 60000 });
    mount('checkpoint=' + crypto.randomUUID() + '&trial=' + trialOwner, imported);
    await screen.findByRole('button', { name: /edge-gateway/ });
    fireEvent.click(screen.getByRole('button', { name: 'common.actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'inspection.workflow.publish' }));
    await waitFor(() => expect(api.futureReview).toHaveBeenCalledOnce());
    expect(api.futureReview.mock.calls[0]![1]).toBe(matching ? earlier.id : null);
    expect(api.trial).not.toHaveBeenCalled();
  }
);

it('fences the retained pending exercise on its own source checkpoint without a recording query', async () => {
  const { later, before } = retainedPracticeRecordings();
  mount('checkpoint=' + later.content.recording.sourceCheckpointId, before);
  await screen.findByRole('button', { name: 'inspection.practice.review' });
  expect(screen.getByRole('button', { name: 'inspection.workflow.trialRun' })).toBeDisabled();
  expect(api.trial).not.toHaveBeenCalled();
});

it('reviews and inserts a returned click, edits it and the waits, then submits the exact checkpoint for authorized trial', async () => {
  const before = source();
  const returned = reviewedReturn(before);
  returned.content.recording.reviewAssertion = { type: 'assertText', target: 'Receipt ready' };
  api.recording.mockResolvedValue(returned);
  api.acknowledge.mockImplementation((_id, _receipt, id: string) => {
    const imported = {
      ...returned,
      content: {
        ...returned.content,
        recording: { ...returned.content.recording, phase: 'imported', importedCheckpointId: id }
      }
    };
    api.recording.mockResolvedValue(imported);
    return Promise.resolve(imported);
  });
  api.review.mockResolvedValue({ reviewId: 'approved-start', roots: [{ origin }], expiresAt: Date.now() + 60000 });
  api.trial.mockResolvedValue({ id: 'trial-run', workflowId: sourceId });
  const router = mount('checkpoint=' + sourceId + '&recording=' + recordingId + '&mode=record', before);
  const review = await screen.findByRole('button', { name: 'inspection.recorder.reviewReturn' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(api.executors).not.toHaveBeenCalled();
  expect(api.start).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.click(review);
  const confirm = await screen.findByRole('dialog');
  fireEvent.click(within(confirm).getByRole('button', { name: 'inspection.browser.recording.insert' }));
  await screen.findByRole('button', { name: /inspection.recorder.action.tap.*Add element/ });
  expect(api.acknowledge).toHaveBeenCalledOnce();
  expect(api.save.mock.calls[0]![0].content.nodeId).toBe('plan-check');
  expect(screen.getByRole('textbox', { name: 'inspection.assertionTarget.assertText' })).toHaveValue('Receipt ready');
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  expect(api.trial).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.workflow.trialRun' }));
  expect(await screen.findByText('inspection.execution.error.BROWSER_READINESS_REQUIRED')).toBeInTheDocument();
  expect(api.review).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.reviewAssertion.configureReady' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.assertionTarget.assertElement' }), {
    target: { value: '#ready' }
  });
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /inspection.recorder.action.tap.*Add element/ }));
  fireEvent.change(
    within(screen.getByRole('region', { name: 'inspection.linear.steps' })).getByRole('textbox', {
      name: 'inspection.operationTarget'
    }),
    { target: { value: 'Add item' } }
  );
  fireEvent.click(screen.getByRole('button', { name: /inspection.node.naturalCheck/ }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'inspection.assertionMode.label' }));
  fireEvent.click(screen.getByText('inspection.assertionMode.assert', { selector: '.ant-select-item-option-content' }));
  expect(screen.getByRole('textbox', { name: 'inspection.extractionPrompt' })).toHaveValue('Read order ID');
  expect(screen.getByRole('button', { name: 'modelCenter.title' })).toBeEnabled();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'inspection.assertionMode.label' }));
  fireEvent.click(
    screen.getByText('inspection.assertionMode.assertRequest', { selector: '.ant-select-item-option-content' })
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.assertionTarget.assertRequest' }), {
    target: { value: '/api/cart' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.assertionTarget.httpStatus' }), {
    target: { value: '201' }
  });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.workflow.trialRun' }));
  await waitFor(() => expect(api.trial).toHaveBeenCalledOnce());
  const [, def, , timeout, , checkpointId, startReview] = api.trial.mock.calls[0]!;
  expect(timeout).toBe(144000);
  expect(startReview).toBe('approved-start');
  expect(api.review.mock.calls[0]![0].definitionJson).toBe(JSON.stringify(def));
  const compiled = (id: string) =>
    def.graph.nodes.find((node: { id: string }) => node.id === id).data as { parameters: { steps: unknown[] } };
  expect(compiled('plan-group').parameters).toMatchObject({ readySelector: '#ready' });
  expect(compiled('recording-' + receipt).parameters.steps).toEqual([
    {
      ...returned.content.recording.steps[0],
      target: 'Add item',
      locator: { kind: 'role', role: 'button', name: 'Add item', frames: [{ kind: 'id', name: 'shop' }] }
    }
  ]);
  expect(compiled('plan-check').parameters.steps).toEqual([
    { type: 'assertRequest', target: '/api/cart', value: '201' }
  ]);
  expect(compiled('plan-check')).not.toHaveProperty('modelProfile');
  expect(def.graph.editorWorkflow.nodes.find((n: { id: string }) => n.id === 'plan-check').data).toMatchObject(
    before.canvas.nodes[2]!.data
  );
  expect(api.save.mock.lastCall![0].content.viewport).toEqual(before.viewport);
  expect(checkpointId).toBe((await api.save.mock.results.at(-1)!.value).id);
  const trajectory = within(await screen.findByRole('region', { name: 'inspection.execution.trajectory' }));
  await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('run')).toBe('trial-run'));
  fireEvent.click(trajectory.getByRole('button', { name: 'inspection.execution.backEdit' }));
  await waitFor(() => {
    const route = new URLSearchParams(router.state.location.search);
    expect(route.get('checkpoint')).toBe(checkpointId);
    expect(route.has('run')).toBe(false);
  });
  expect(api.trial).toHaveBeenCalledOnce();
  fireEvent.click(await screen.findByRole('button', { name: /inspection.node.naturalCheck.*201/ }));
  expect(screen.getByRole('textbox', { name: 'inspection.assertionTarget.assertRequest' })).toHaveValue('/api/cart');
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.assertionTarget.httpStatus' }), {
    target: { value: '202' }
  });
  expect(screen.queryByRole('dialog', { name: 'inspection.recorder.direct.title' })).not.toBeInTheDocument();
  expect(api.executors).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.workflow.trialRun' }));
  await waitFor(() => expect(api.trial).toHaveBeenCalledTimes(2));
  const retryCheck = api.trial.mock.lastCall![1].graph.nodes.find((n: { id: string }) => n.id === 'plan-check');
  expect(retryCheck.data.parameters.steps).toEqual([{ type: 'assertRequest', target: '/api/cart', value: '202' }]);
  expect(await screen.findByRole('region', { name: 'inspection.execution.trajectory' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'inspection.reviewAssertion.open' })).toBeNull();
});

it('offers the real canvas for a custom branch and passes along its exact graph', async () => {
  const before = source();
  before.canvas.nodes.push({
    id: 'extra',
    type: 'language',
    data: { modelProfile: 'language@9', prompt: 'Summarize' }
  });
  before.canvas.edges.push({ sourceNodeID: 'plan-group', targetNodeID: 'extra' });
  mount('checkpoint=' + sourceId, before);
  expect(await screen.findByText('inspection.linear.canvasRequired')).toBeInTheDocument();
  expect(api.canvas).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.direct.advancedCanvas' }));
  expect(await screen.findByText('FlowGram')).toBeInTheDocument();
  expect(api.canvas.mock.lastCall![0].workflow).toEqual(before.canvas);
  expect(screen.queryByRole('button', { name: 'inspection.linear.editSteps' })).not.toBeInTheDocument();
  expect(api.start).not.toHaveBeenCalled();
});

it('opens the explicit canvas entry and switches to the same editable draft without starting a recording', async () => {
  mount('mode=canvas');
  expect(await screen.findByText('FlowGram')).toBeInTheDocument();
  const check = api.canvas.mock.lastCall![0].workflow.nodes.find((node: { id: string }) => node.id === 'plan-check');
  expect(check.data).not.toHaveProperty('assertionMode');
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.workspace.name' }), {
    target: { value: 'Keep this name' }
  });
  const live = source();
  const props = api.canvas.mock.lastCall![0];
  props.snapshotRef.current = () => live.canvas;
  props.viewportRef.current = () => live.viewport;
  fireEvent.click(screen.getByRole('button', { name: 'inspection.linear.editSteps' }));
  expect(screen.getByRole('heading', { name: 'inspection.linear.steps' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'inspection.workspace.name' })).toHaveValue('Keep this name');
  expect(screen.getByRole('button', { name: /inspection.node.openPage.*shop.example.test/ })).toBeInTheDocument();
  expect(screen.queryByText('inspection.authoring.edit')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.linear.nodeSettings' }));
  expect(api.canvas.mock.lastCall![0].restoreView).toMatchObject({ nodeId: 'plan-group', viewport: live.viewport });
  expect(api.start).not.toHaveBeenCalled();
});

it.each(['', 'mode=record'])('starts with empty visible text after cancelling URL entry (%j)', async query => {
  api.executors.mockResolvedValue([]);
  mount(query);
  const dialog = await screen.findByRole('dialog', { name: 'inspection.recorder.direct.title' });
  expect(within(dialog).getByRole('textbox', { name: 'inspection.recorder.direct.target' })).toHaveValue('');
  expect(api.start).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'common.cancel' }));
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /inspection.node.naturalCheck/ }));
  const expected = screen.getByRole('textbox', { name: 'inspection.assertionTarget.assertText' });
  expect(expected).toHaveValue('');
  expect(expected).toHaveAttribute('aria-invalid', 'true');
  expect(api.profiles).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.direct.entry' }));
  expect(await screen.findByRole('dialog', { name: 'inspection.recorder.direct.title' })).toBeInTheDocument();
  expect(api.start).not.toHaveBeenCalled();
});

it('requires authored readiness and visible text before submitting a model-free trial', async () => {
  api.executors.mockResolvedValue([]);
  api.review.mockResolvedValue({ reviewId: 'review', roots: [{ origin }], expiresAt: Date.now() + 60000 });
  api.trial.mockResolvedValue({ id: 'trial-run', workflowId: sourceId });
  mount('');
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'common.cancel' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.workspace.name' }), { target: { value: 'Shop' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.targetUrl' }), { target: { value: origin } });
  const trial = screen.getByRole('button', { name: 'inspection.workflow.trialRun' });
  fireEvent.click(trial);
  expect(await screen.findByText('inspection.execution.error.BROWSER_READINESS_REQUIRED')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /inspection.node.pageReady/ }));
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.assertionMode.assertText' }), {
    target: { value: 'Cart' }
  });
  fireEvent.click(trial);
  expect(await screen.findByText('inspection.execution.error.INVALID_ASSERTION_TARGET')).toBeInTheDocument();
  expect(api.save).not.toHaveBeenCalled();
  expect(api.review).not.toHaveBeenCalled();
  expect(api.trial).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /inspection.node.naturalCheck/ }));
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.assertionTarget.assertText' }), {
    target: { value: 'Order complete' }
  });
  fireEvent.click(trial);
  await waitFor(() => expect(api.trial).toHaveBeenCalledOnce());
  const [, definition, , , , , review] = api.trial.mock.calls[0]!;
  const check = definition.graph.nodes.find((node: { id: string }) => node.id === 'plan-check').data;
  expect(check.parameters.steps).toEqual([{ type: 'assertText', target: 'Order complete' }]);
  expect(check).not.toHaveProperty('capability');
  expect(check).not.toHaveProperty('modelProfile');
  expect(review).toBe('review');
  expect(api.profiles).not.toHaveBeenCalled();
});

it('offers compact bordered actions for an existing visual check and keeps its checkpoint navigation', async () => {
  mount('checkpoint=' + sourceId);
  fireEvent.click(await screen.findByRole('button', { name: /inspection.node.naturalCheck/ }));
  expect(screen.getByRole('textbox', { name: 'inspection.assertion' })).toHaveValue('Check the receipt');
  const models = screen.getByRole('button', { name: 'modelCenter.title' });
  const settings = screen.getByRole('button', { name: 'inspection.linear.nodeSettings' });
  for (const button of [models, settings]) {
    expect(button).toHaveClass('ant-btn-default', 'ant-btn-sm');
    expect(button).toHaveAttribute('type', 'button');
    button.focus();
    expect(button).toHaveFocus();
  }
  fireEvent.click(models);
  const confirm = await screen.findByRole('dialog', { name: 'inspection.checkpoint.prompt' });
  expect(within(confirm).getByRole('button', { name: 'inspection.checkpoint.saveContinue' })).toBeEnabled();
  fireEvent.click(within(confirm).getByRole('button', { name: 'common.cancel' }));
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.click(settings);
  expect(api.canvas.mock.lastCall![0].restoreView.nodeId).toBe('plan-check');
});

it('opens the original sign-in node with its bound references for editing', async () => {
  const before = source();
  const login = {
    id: 'captured-login',
    type: 'signIn',
    data: {
      modelProfile: 'vision@2',
      credentialRef: 'fixture-ref',
      credentialBindingRef: 'fixture-binding',
      loginMode: 'manual'
    }
  };
  before.canvas.nodes.push(login);
  before.canvas.edges[0]!.targetNodeID = login.id;
  before.canvas.edges.push({ sourceNodeID: login.id, targetNodeID: 'plan-group' });
  mount('checkpoint=' + sourceId, before);
  fireEvent.click(await screen.findByRole('button', { name: /inspection.node.signIn/ }));
  fireEvent.click(screen.getByRole('button', { name: 'inspection.linear.signInSettings' }));
  expect(api.canvas.mock.lastCall![0].restoreView.nodeId).toBe(login.id);
  expect(api.canvas.mock.lastCall![0].workflow.nodes).toContainEqual(login);
});

it.each([false, true])(
  'reopens the historical imported checkpoint at its check (advanced graph: %s)',
  async advanced => {
    const before = source();
    const group = 'recording-' + receipt;
    before.canvas.nodes.push({
      id: group,
      type: 'stepGroup',
      data: {
        operations: [{ kind: 'tap', target: 'Apply' }],
        ...(advanced ? { groupRef: 'shared' } : {})
      }
    });
    before.canvas.edges.find(edge => edge.targetNodeID === 'plan-check')!.targetNodeID = group;
    before.canvas.edges.push({ sourceNodeID: group, targetNodeID: 'plan-check' });
    before.nodeId = group;
    api.recording.mockResolvedValue({
      ...reviewedReturn(before),
      content: {
        ...before,
        recording: { ...reviewedReturn(before).content.recording, phase: 'imported', importedCheckpointId: sourceId }
      }
    });
    mount('checkpoint=' + sourceId + '&recording=' + recordingId, before);
    if (advanced) {
      expect(await screen.findByText('FlowGram')).toBeInTheDocument();
      expect(api.canvas.mock.lastCall![0].restoreView.nodeId).toBe('plan-check');
    } else {
      expect(await screen.findByRole('textbox', { name: 'inspection.assertion' })).toHaveValue('Check the receipt');
      expect(screen.getByRole('button', { name: /inspection.node.naturalCheck/ })).toHaveFocus();
      expect(screen.getByRole('button', { name: 'inspection.workflow.trialRun' })).toBeEnabled();
    }
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: 'inspection.workspace.name' }), {
      target: { value: 'Keep local edit' }
    });
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
    expect(api.trial).not.toHaveBeenCalled();
  }
);

it('keeps an edited assertion in the current imported checkpoint through the next trial', async () => {
  const before = source();
  before.canvas.nodes.find(node => node.type === 'pageReady')!.data.readySelector = 'body';
  const returned = reviewedReturn(before);
  const recording = returned.content.recording;
  recording.reviewAssertion = { type: 'assertRequest', target: '/receipts', value: '200' };
  const { after } = prepareRecordingReturn(returned, before, 0);
  recording.phase = 'imported';
  recording.importedCheckpointId = sourceId;
  api.recording.mockResolvedValue(returned);
  api.review.mockResolvedValue({ reviewId: 'approved', roots: [{ origin }], expiresAt: Date.now() + 60000 });
  api.trial.mockResolvedValue({ id: 'trial-run', workflowId: sourceId });
  const query = 'checkpoint=' + sourceId + '&recording=' + recordingId;
  const router = mount(query, { ...after, nodeId: recording.targetNodeId, viewport: before.viewport });
  await screen.findByRole('button', { name: 'inspection.recorder.reopenTab' });
  const status = () => screen.getByRole('textbox', { name: 'inspection.assertionTarget.httpStatus' });
  expect(status()).toHaveValue('200');
  fireEvent.change(status(), { target: { value: '209' } });
  expect(screen.queryByRole('link', { name: 'inspection.reviewAssertion.open' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /inspection.node.pageReady/ }));
  fireEvent.click(screen.getByRole('button', { name: /inspection.node.naturalCheck/ }));
  expect(status()).toHaveValue('209');
  expect(router.state.location.search).toBe('?' + query);
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  expect(api.save).not.toHaveBeenCalled();
  expect(api.trial).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.workflow.trialRun' }));
  await waitFor(() => expect(api.trial).toHaveBeenCalledOnce());
  const check = api.trial.mock.calls[0]![1].graph.nodes.find((n: { id: string }) => n.id === recording.targetNodeId);
  expect(check.data.parameters.steps).toEqual([{ type: 'assertRequest', target: '/receipts', value: '209' }]);
  expect(recording.reviewAssertion.value).toBe('200');
});

it('offers the historical blank wait from the trial error and changes only its selector on explicit choice', async () => {
  const before = source();
  const ready = before.canvas.nodes.find(node => node.type === 'pageReady')!;
  ready.data.timeoutMs = 47000;
  before.nodeId = 'plan-check';
  const returned = reviewedReturn(before);
  api.recording.mockResolvedValue(returned);
  mount('checkpoint=' + sourceId + '&recording=' + recordingId, before);
  await screen.findByRole('textbox', { name: 'inspection.assertion' });
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.workflow.trialRun' }));
  const error = await screen.findByText('inspection.execution.error.BROWSER_READINESS_REQUIRED');
  fireEvent.click(
    within(error.closest<HTMLElement>('[role=alert]')!).getByRole('button', {
      name: 'inspection.reviewAssertion.configureReady'
    })
  );
  const selector = screen.getByRole('textbox', { name: 'inspection.assertionTarget.assertElement' });
  expect(selector).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.reviewAssertion.basicReady' }));
  expect(selector).toHaveValue('body');
  expect(screen.queryByText('inspection.execution.error.BROWSER_READINESS_REQUIRED')).toBeNull();
  expect(
    screen.getByRole('button', { name: /inspection.node.pageReady.*inspection.reviewAssertion.basicReady/ })
  ).toBeInTheDocument();
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  expect(api.save).not.toHaveBeenCalled();
  expect(api.trial).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.linear.nodeSettings' }));
  const graph = api.canvas.mock.lastCall![0].workflow;
  expect(graph.nodes.find((node: { id: string }) => node.id === ready.id).data).toEqual({
    ...ready.data,
    readySelector: 'body'
  });
  expect(graph.nodes.filter((node: { id: string }) => node.id !== ready.id)).toEqual(
    before.canvas.nodes.filter(node => node.id !== ready.id)
  );
});
