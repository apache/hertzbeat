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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { RecordingWorkspace } from './recording-workspace';
import { RecordingAuthentication } from './recording-authentication';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { origin?: string }) => key + (options?.origin ?? ''),
    i18n: { language: 'en' }
  })
}));
vi.mock('@/platform/neko', () => ({
  NekoViewer: ({ serverUrl, disabled }: { serverUrl: string; disabled: boolean }) => (
    <div data-testid="live-desktop" data-server-url={serverUrl} aria-disabled={disabled} />
  )
}));
afterEach(cleanup);

function expectSameTabHref(link: HTMLElement, path: string) {
  expect(link).toHaveAttribute('href', path);
  expect(link.getAttribute('target') || '_self').toBe('_self');
}

function expectStandaloneCheckpointLinks(container: HTMLElement, path: string, reviewedAssertion = false) {
  for (const region of ['header', 'footer']) {
    const name =
      reviewedAssertion && region === 'footer' ? 'inspection.reviewAssertion.open' : 'inspection.recorder.openCanvas';
    const link = within(container.querySelector(region)!).getByRole('link', { name });
    expectSameTabHref(link, path);
  }
}

function workspace(): RecordingWorkspaceView {
  return {
    draft: {
      id: '11111111-1111-4111-8111-111111111111',
      revision: 1,
      workflowId: null,
      baseDraftVersion: 0,
      updatedAt: 1,
      content: {
        name: 'Local fixture',
        nodeId: '',
        canvas: { nodes: [{ id: 'check', type: 'naturalCheck', data: { title: 'Fixture check' } }], edges: [] },
        recording: {
          sourceCheckpointId: '22222222-2222-4222-8222-222222222222',
          sourceRevision: 1,
          runId: '33333333-3333-4333-8333-333333333333',
          scope: 'root',
          phase: 'review',
          steps: [],
          captureSteps: [],
          targetNodeId: 'check'
        }
      }
    },
    browser: {
      scopes: ['root'],
      scope: 'root',
      held: true,
      busy: false,
      continuity: 0,
      error: '',
      select: vi.fn(),
      perform: vi.fn()
    },
    steps: [
      { type: 'input', target: 'Search', value: 'query', locator: { kind: 'label', name: 'Search' } },
      { type: 'tap', target: 'Apply' },
      { type: 'tap', target: 'Next page', navigation: '/next' }
    ],
    target: 'check',
    writable: true,
    busy: false,
    dirty: false,
    recovery: false,
    error: '',
    change: vi.fn(),
    claim: vi.fn(),
    save: vi.fn(),
    saveAssertion: vi.fn(),
    ready: vi.fn(),
    reopen: vi.fn(),
    recover: vi.fn(),
    discardRecovery: vi.fn(),
    cancel: vi.fn(),
    saveSession: vi.fn()
  };
}
it('keeps only the selected step expanded and changes step selection without a browser command', async () => {
  const state = workspace();
  render(<RecordingWorkspace state={state} />);
  expect(screen.getAllByRole('textbox')).toHaveLength(2);
  const previousField = screen.getByDisplayValue('Search');
  fireEvent.click(screen.getByRole('button', { name: /Next page/ }));
  expect(screen.getAllByRole('textbox')).not.toContain(previousField);
  await waitFor(() => expect(previousField).not.toBeInTheDocument());
  expect(screen.getByDisplayValue('/next')).toBeInTheDocument();
  fireEvent.change(screen.getByDisplayValue('Next page'), { target: { value: 'Next' } });
  expect(state.change).toHaveBeenCalledWith(
    [state.steps[0], state.steps[1], { ...state.steps[2], target: 'Next' }],
    'check'
  );
  expect(state.browser.perform).not.toHaveBeenCalled();
});
it('keeps return review as the completion action and never starts a trial or overwrites the canvas', () => {
  const state = workspace();
  render(<RecordingWorkspace state={state} />);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.return' }));
  expect(state.ready).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'inspection.workflow.run' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'inspection.recorder.openCanvas' })).toHaveAttribute(
    'href',
    expect.stringContaining('checkpoint=')
  );
  expect(state.browser.perform).not.toHaveBeenCalled();
});
it('retains business steps while an authentication boundary blocks import until a target session is explicitly saved', () => {
  const state = workspace();
  state.draft.content.recording.authentication = { afterStep: 1, state: 'pending' };
  const { rerender } = render(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.returnAuthenticated' })).toBeDisabled();
  expect(screen.getByText('inspection.recorder.authentication.pending')).toBeInTheDocument();
  expect(screen.getByDisplayValue('Search')).toBeDisabled();
  state.draft.content.recording.authentication.state = 'complete';
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.save' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.returnAuthenticated' })).toBeDisabled();
  expect(state.ready).not.toHaveBeenCalled();
});
it('switches narrow panes without releasing the same browser or losing edits', () => {
  const state = workspace();
  const { container } = render(<RecordingWorkspace state={state} />);
  const browser = container.querySelector('[data-pane-tab="browser"]')!;
  const steps = container.querySelector('[data-pane-tab="steps"]')!;
  fireEvent.click(browser);
  expect(browser).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(browser, { key: 'ArrowLeft' });
  expect(steps).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(steps, { key: 'End' });
  expect(browser).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(browser, { key: 'Home' });
  expect(steps).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByDisplayValue('query')).toBeInTheDocument();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it.each([false, true])('opens the imported draft in the same tab (reviewed assertion: %s)', async reviewedAssertion => {
  const state = workspace();
  state.writable = false;
  state.browser.held = false;
  state.browser.scopes = [];
  state.draft.workflowId = '44444444-4444-4444-8444-444444444444';
  state.draft.content.recording.phase = 'imported';
  const imported = '55555555-5555-4555-8555-555555555555';
  state.draft.content.recording.importedCheckpointId = imported;
  if (reviewedAssertion) state.draft.content.recording.reviewAssertion = { type: 'assertText', target: 'Orders' };
  const { container } = render(<RecordingWorkspace state={state} />);
  const editor = `/inspections/${state.draft.workflowId}/edit`;
  expect(screen.queryByRole('button', { name: 'inspection.recorder.claim' })).not.toBeInTheDocument();
  expectStandaloneCheckpointLinks(
    container,
    `${editor}?checkpoint=${imported}&recording=${state.draft.id}&check=check`,
    reviewedAssertion
  );
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.more' }));
  expectSameTabHref(await screen.findByRole('link', { name: 'inspection.recorder.currentFlow' }), editor);
  expect(state.claim).not.toHaveBeenCalled();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it('explains a closed direct browser without instructing the operator to create a trial first', () => {
  const state = workspace();
  state.writable = false;
  state.browser.held = false;
  state.browser.scopes = [];
  state.draft.content.recording.phase = 'imported';
  state.draft.content.recording.direct = {
    targetUrl: 'http://127.0.0.1:4200/.tmp/fixture.html',
    collectorIdentity: 'main-default-collector',
    state: 'closed'
  };
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.recorder.direct.noBrowser')).toBeInTheDocument();
  expect(screen.queryByText('inspection.browser.empty')).not.toBeInTheDocument();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it('retains explicit document claim for an imported candidate whose executor browser is still active', () => {
  const state = workspace();
  state.writable = false;
  state.browser.held = false;
  state.browser.busy = true;
  state.draft.content.recording.phase = 'imported';
  render(<RecordingWorkspace state={state} />);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.claim' }));
  expect(state.claim).toHaveBeenCalledOnce();
  expect(state.browser.perform).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'inspection.operationValue' })).toBeDisabled();
});

it('uses the live desktop without snapshot click targets or separate ordinary-input controls', () => {
  const state = workspace();
  const serverUrl = '/api/inspection-workflows/runs/run/browser-workspaces/root/desktop/client';
  state.browser.desktop = { provider: 'neko', sessionId: 'session', serverUrl, width: 1280, height: 720 };
  state.browser.frame = { id: 'snapshot', image: 'eA==', width: 1280, height: 720, buttons: [] };
  const { rerender } = render(<RecordingWorkspace state={state} />);
  expect(screen.getByTestId('live-desktop')).toHaveAttribute('data-server-url', serverUrl);
  expect(screen.queryByRole('img', { name: 'inspection.browser.snapshot' })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'inspection.browser.input.value' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'inspection.browser.refresh' })).not.toBeInTheDocument();
  state.browser.busy = true;
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByTestId('live-desktop')).toHaveAttribute('aria-disabled', 'true');
  state.browser.held = false;
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.queryByTestId('live-desktop')).not.toBeInTheDocument();
});

it('does not promise login controls or a screenshot after a native privacy rejection supplies neither', () => {
  const state = workspace();
  state.browser.error = 'WORKSPACE_SENSITIVE';
  state.browser.held = false;
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.browser.sensitiveUnavailable')).toBeInTheDocument();
  expect(screen.queryByText('inspection.browser.sensitive')).not.toBeInTheDocument();
  expect(screen.queryByRole('img', { name: 'inspection.browser.snapshot' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'inspection.browser.auth.title' })).not.toBeInTheDocument();
});

it('retains the supported human-login guidance when real controls and a screenshot are available', () => {
  const state = workspace();
  state.browser.error = 'WORKSPACE_SENSITIVE';
  state.browser.authentication = { state: 'pending', fields: [] };
  state.browser.frame = { id: 'login', image: 'eA==', width: 1280, height: 720, buttons: [] };
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.browser.sensitive')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'inspection.browser.snapshot' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'inspection.browser.auth.title' })).toBeInTheDocument();
});

it.each([
  { frame: true, authentication: false, key: 'inspection.browser.sensitiveReadOnly' },
  { frame: false, authentication: true, key: 'inspection.browser.auth.sensitive' }
])('only describes the capabilities actually present: $key', ({ frame, authentication, key }) => {
  const state = workspace();
  state.browser.error = 'WORKSPACE_SENSITIVE';
  if (frame) state.browser.frame = { id: 'image', image: 'eA==', width: 1280, height: 720, buttons: [] };
  if (authentication) state.browser.authentication = { state: 'pending', fields: [] };
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByText(key)).toBeInTheDocument();
  expect(screen.queryByText('inspection.browser.sensitive')).not.toBeInTheDocument();
});

it.each([
  ['BROWSER_SCOPE_BUSY', 'inspection.recorder.interactiveBrowsersBusy'],
  ['BROWSER_DOMAIN_START_FAILED', 'inspection.recorder.direct.startFailed'],
  ['BROWSER_TARGET_DNS_UNRESOLVED', 'inspection.authorization.unresolved'],
  ['BROWSER_TARGET_POLICY_CONFLICT', 'browserDomain.errors.conflict'],
  ['DIRECT_RECORDING_CLEANUP_PENDING', 'inspection.recorder.browserClosing']
])('shows the saved refusal %s in each pane and keeps the explicit reopen action', (code, key) => {
  const state = workspace();
  const recording = state.draft.content.recording;
  recording.phase = 'interrupted';
  recording.errorCode = code;
  recording.direct = { state: 'interrupted', targetUrl: 'http://localhost/fixture', collectorIdentity: 'executor' };
  state.browser.held = false;
  state.browser.scopes = [];
  state.steps = [];
  state.writable = false;
  state.canRestart = false;
  state.restart = vi.fn();
  const view = render(<RecordingWorkspace state={state} />);
  for (const name of ['inspection.browser.recording.title', 'inspection.browser.title']) {
    const pane = screen.getByRole('region', { name });
    expect(within(pane).getByText(key)).toBeInTheDocument();
  }
  expect(screen.queryByRole('button', { name: 'inspection.recorder.reopenBrowser' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.claim' }));
  expect(state.claim).toHaveBeenCalledOnce();
  state.writable = true;
  state.canRestart = true;
  view.rerender(<RecordingWorkspace state={state} />);
  expect(within(screen.getByRole('region', { name: 'inspection.browser.title' })).getByText(key)).toBeInTheDocument();
  expect(state.browser.perform).not.toHaveBeenCalled();
  expect(state.restart).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reopenBrowser' }));
  expect(state.restart).toHaveBeenCalledOnce();
});

it('keeps the generic interruption messages for an unrecognized saved code', () => {
  const state = workspace();
  state.draft.content.recording.phase = 'interrupted';
  state.draft.content.recording.errorCode = 'BROWSER_TARGET_DNS_UNRESOLVED_DETAIL';
  state.draft.content.recording.direct = {
    state: 'interrupted',
    targetUrl: 'https://example.test/',
    collectorIdentity: 'executor'
  };
  state.browser.held = false;
  state.browser.scopes = [];
  state.canRestart = true;
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.browser.disconnected')).toBeInTheDocument();
  expect(screen.getByText('inspection.recorder.browserClosed')).toBeInTheDocument();
  expect(screen.queryByText(/BROWSER_TARGET_|inspection.authorization.unresolved/)).not.toBeInTheDocument();
});

it('reopens a confirmed unavailable browser explicitly and blocks the action during unresolved edits', () => {
  const state = workspace();
  state.browser.held = false;
  state.browser.scopes = [];
  state.canRestart = true;
  state.browser.error = 'WORKSPACE_CLOSED';
  state.draft.content.recording.steps = state.steps;
  state.draft.content.recording.direct = {
    state: 'closed',
    targetUrl: 'http://localhost/fixture',
    collectorIdentity: 'executor'
  };
  state.restart = vi.fn();
  const { rerender } = render(<RecordingWorkspace state={state} />);
  const browser = within(screen.getByRole('region', { name: 'inspection.browser.title' }));
  const closed = browser.getByText('inspection.recorder.browserClosed');
  expect(closed.closest('[role="status"], [role="alert"]')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Next page/ })).toBeVisible();
  expect(screen.queryByText('inspection.recorder.direct.noBrowser')).not.toBeInTheDocument();
  expect(screen.queryByText('inspection.browser.closed')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reopenBrowser' }));
  expect(state.restart).toHaveBeenCalledOnce();
  expect(state.browser.perform).not.toHaveBeenCalled();
  state.dirty = true;
  state.browser.error = 'WORKSPACE_OWNER_CONFLICT';
  rerender(<RecordingWorkspace state={state} />);
  expect(browser.getByRole('button', { name: 'inspection.recorder.reopenBrowser' })).toBeDisabled();
  expect(browser.getByRole('alert')).toHaveTextContent('inspection.browser.denied');
  expect(browser.getByText('inspection.recorder.browserClosed')).toBeVisible();
});

it('guides a read-only live recording to its explicit tab claim while the session controls are disabled', () => {
  const state = workspace();
  state.draft.content.recording.phase = 'recording';
  state.draft.content.recording.direct = {
    state: 'started',
    targetUrl: 'https://example.test/',
    collectorIdentity: 'local'
  };
  state.writable = false;
  Object.assign(state.browser, { held: false, busy: true, scopeLocked: true });
  const { rerender } = render(<RecordingWorkspace state={state} />);
  const browser = within(screen.getByRole('region', { name: 'inspection.browser.title' }));
  expect(screen.getByRole('button', { name: 'inspection.recorder.claim' })).toBeEnabled();
  expect(browser.getByRole('combobox')).toBeDisabled();
  expect(browser.getByRole('button', { name: 'inspection.browser.take' })).toBeDisabled();
  expect(browser.queryByText('inspection.recorder.browserStartHint')).not.toBeInTheDocument();
  expect(browser.getByText('inspection.recorder.claimRecordingHint')).toBeVisible();
  state.writable = true;
  state.browser.busy = false;
  rerender(<RecordingWorkspace state={state} />);
  expect(browser.queryByText('inspection.recorder.claimRecordingHint')).not.toBeInTheDocument();
  expect(browser.queryByText('inspection.recorder.browserStartHint')).not.toBeInTheDocument();
  expect(browser.getByRole('button', { name: 'inspection.browser.take' })).toBeEnabled();
  state.browser.scopeLocked = false;
  rerender(<RecordingWorkspace state={state} />);
  expect(browser.getByText('inspection.recorder.browserStartHint')).toBeVisible();
});

it('points an interrupted capture with confirmed steps to review and keeps the terminal diagnostic', () => {
  const state = workspace();
  state.draft.content.recording.captureSteps = state.steps;
  state.draft.content.recording.phase = 'interrupted';
  state.draft.content.recording.errorCode = 'WORKSPACE_RECORDING_INCOMPLETE';
  state.steps = [];
  state.recovery = true;
  state.recoveryUncertain = true;
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.browser.recording.incomplete')).toBeVisible();
  expect(screen.getByText('inspection.recorder.reviewCaptureFirst')).toBeVisible();
  expect(screen.queryByText('inspection.browser.recording.empty')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'inspection.recorder.reviewConfirmed' })).toBeEnabled();
  expect(state.recover).not.toHaveBeenCalled();
});

it('offers confirmed-step review without presenting an uncertain native command as replayable input', () => {
  const state = workspace();
  state.recovery = true;
  state.recoveryUncertain = true;
  const { rerender } = render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.recorder.connectionInterrupted')).toBeInTheDocument();
  expect(screen.queryByText('inspection.recorder.unsaved')).not.toBeInTheDocument();
  expect(screen.queryByText('inspection.recorder.saved')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reviewConfirmed' }));
  expect(state.recover).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.keepSaved' }));
  expect(state.discardRecovery).toHaveBeenCalledOnce();
  expect(state.browser.perform).not.toHaveBeenCalled();
  state.recovery = false;
  state.confirmedCapture = true;
  state.reviewCapture = vi.fn();
  rerender(<RecordingWorkspace state={state} />);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reviewConfirmed' }));
  expect(state.reviewCapture).toHaveBeenCalledOnce();
});

it('labels genuine step edits as unsaved while an action is unconfirmed or local edits await restoration', () => {
  const state = workspace();
  state.dirty = true;
  state.recoveryUncertain = true;
  const { rerender } = render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.recorder.unsaved')).toBeVisible();
  state.dirty = false;
  state.recovery = true;
  state.recoveryUncertain = false;
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.recorder.unsaved')).toBeVisible();
  expect(screen.getByText('inspection.recorder.recovery')).toBeVisible();
});

it('requires an explicit capture decision before starting a new recording and keeps saving reviewed edits available', () => {
  const state = workspace();
  state.confirmedCapture = true;
  state.captureNeedsReview = true;
  const { rerender } = render(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.recordMore' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.reviewConfirmed' })).toHaveClass('ant-btn-primary');
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.keepSaved' }));
  expect(state.discardRecovery).toHaveBeenCalledOnce();
  state.dirty = true;
  state.confirmedCapture = false;
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.saveSteps' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.saveSteps' })).toHaveClass('ant-btn-primary');
});

it('shows a confirmed recorder interruption separately from a transport interruption and keeps its desktop interactive', () => {
  const state = workspace();
  state.recovery = true;
  state.browser.recordingFailureLive = true;
  state.browser.inputBlocked = false;
  state.browser.desktop = { provider: 'neko', sessionId: 'session', serverUrl: '/desktop', width: 1280, height: 720 };
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.recorder.recordingInterrupted')).toBeInTheDocument();
  expect(screen.queryByText('inspection.recorder.connectionInterrupted')).not.toBeInTheDocument();
  expect(screen.getByTestId('live-desktop')).toHaveAttribute('aria-disabled', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reviewConfirmed' }));
  expect(state.recover).toHaveBeenCalledOnce();
});

it('displays the server-owned total deadline and an expired session can be explicitly reopened', () => {
  const state = workspace();
  state.draft.content.recording.direct = {
    targetUrl: 'http://localhost/fixture',
    collectorIdentity: 'executor',
    state: 'closed',
    expiresAt: 1900000000000
  };
  state.draft.content.recording.errorCode = 'DIRECT_RECORDING_EXPIRED';
  state.canRestart = true;
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.recorder.sessionDeadline').closest('time')).toHaveAttribute(
    'datetime',
    new Date(1900000000000).toISOString()
  );
  expect(screen.getByText('inspection.recorder.sessionExpired')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'inspection.recorder.reopenBrowser' })).toBeEnabled();
});

it('allows stopping during background frame capture but retains operation and ownership fences', () => {
  const state = workspace();
  state.draft.content.recording.phase = 'recording';
  state.busy = true;
  state.browser.busy = true;
  state.browser.inputBlocked = false;
  const { rerender } = render(<RecordingWorkspace state={state} />);
  const stop = () => screen.getByRole('button', { name: 'inspection.browser.recording.stop' });
  expect(stop()).toBeEnabled();
  fireEvent.click(stop());
  expect(state.browser.perform).toHaveBeenCalledWith('stop');
  state.browser.inputBlocked = true;
  rerender(<RecordingWorkspace state={state} />);
  expect(stop()).toBeDisabled();
  state.browser.inputBlocked = false;
  state.browser.held = false;
  rerender(<RecordingWorkspace state={state} />);
  expect(stop()).toBeDisabled();
});

it('reserves the business tip for a live writable page with available controls', () => {
  const state = workspace();
  const recording = state.draft.content.recording;
  recording.phase = 'recording';
  recording.direct = { state: 'started', targetUrl: 'https://fixture.invalid', collectorIdentity: 'main' };
  const page = {
    status: 'live',
    frame: { id: 'f', leaseId: 'l', sequence: 1, width: 800, height: 600, interactive: true, image: 'eA==' },
    send: vi.fn(),
    refresh: vi.fn()
  } as const;
  state.browser.page = page;
  const view = render(<RecordingWorkspace state={state} />);
  const tip = () => document.querySelector<HTMLElement>('[data-recording-tip]');
  expect(tip()).toHaveAttribute('data-recording-tip', 'business');
  for (const changed of [
    { writable: false },
    { recovery: true },
    { error: 'inspection.recorder.conflict' },
    { browser: { ...state.browser, held: false } },
    { browser: { ...state.browser, inputBlocked: true } },
    { browser: { ...state.browser, page: { status: 'connecting' as const, send: page.send, refresh: page.refresh } } },
    { browser: { ...state.browser, page: { ...page, selection: { token: 'menu', label: 'Choices', options: [] } } } }
  ]) {
    view.rerender(<RecordingWorkspace state={{ ...state, ...changed }} />);
    expect(tip()).toBeNull();
  }
  recording.direct.expiresAt = Date.now() - 1;
  view.rerender(<RecordingWorkspace state={state} />);
  expect(tip()).toBeNull();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it('guides the practice on the left from explicit fill through confirmed login and navigation', async () => {
  const state = workspace();
  const recording = state.draft.content.recording;
  recording.phase = 'recording';
  recording.direct = {
    state: 'started',
    targetUrl: 'http://practice.hertzbeat.invalid/zh-cn/',
    collectorIdentity: 'main'
  };
  state.draft.content.canvas.nodes.push({
    id: 'open',
    type: 'openPage',
    data: { targetUrl: recording.direct.targetUrl }
  });
  const page = {
    status: 'live',
    frame: {
      id: 'page',
      leaseId: 'lease',
      sequence: 1,
      width: 800,
      height: 600,
      interactive: true,
      credentialFillSupported: true,
      image: 'eA=='
    },
    send: vi.fn(),
    refresh: vi.fn()
  } as const;
  recording.authentication = { credentialRef: 'practice-ref', loginMode: 'manual', state: 'configured', afterStep: 0 };
  state.fillCredential = vi.fn().mockResolvedValue(undefined);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = render(<RecordingWorkspace state={state} />, { wrapper });
  const guide = () => view.container.querySelector<HTMLElement>('[data-inspection-practice-guide]');
  const stage = (value: string) => expect(guide()).toHaveAttribute('data-practice-stage', value);
  const tour = () => document.querySelector('.ant-tour [data-practice-tour]');
  const waitForTourAt = (step: string, control: HTMLElement) =>
    waitFor(() => {
      const instruction = tour();
      expect(instruction).toHaveAttribute('data-practice-tour', step);
      expect(control).toHaveAttribute('data-practice-tour-active', step);
      expect(control.getAttribute('aria-describedby')?.split(/\s+/)).toContain(instruction?.id);
    });
  stage('opening');
  const auth = recording.authentication;
  delete recording.authentication;
  recording.phase = 'idle';
  state.browser.error = 'WORKSPACE_STALE_FRAME';
  state.browser.page = { ...page, status: 'error', error: 'WORKSPACE_STALE_FRAME' };
  view.rerender(<RecordingWorkspace state={state} />);
  stage('refresh');
  expect(screen.getByRole('button', { name: 'inspection.browser.refresh' })).toBeEnabled();
  state.browser.page = page;
  view.rerender(<RecordingWorkspace state={state} />);
  stage('record');
  state.browser.error = 'WORKSPACE_OWNER_REQUIRED';
  view.rerender(<RecordingWorkspace state={state} />);
  stage('paused');
  expect(screen.getByText('inspection.browser.denied')).toBeVisible();
  state.browser.error = '';
  recording.phase = 'recording';
  recording.authentication = auth;
  await act(async () => {
    view.rerender(<RecordingWorkspace state={state} />);
    await import('antd/es/tour/index.js');
  });
  stage('fill');
  const fill = screen.getByRole('button', { name: 'inspection.recorder.fill.action' });
  await waitForTourAt('fill', fill);
  expect(guide()?.querySelector('[aria-current="step"]')).toHaveTextContent('1 / 4');
  expect(state.fillCredential).not.toHaveBeenCalled();
  await act(() => Promise.resolve(fireEvent.click(fill)));
  stage('submit');
  expect(tour()).toBeNull();
  fireEvent.load(screen.getByRole('img', { name: 'inspection.browser.snapshot' }));
  await waitForTourAt('submit', screen.getByRole('textbox', { name: 'inspection.browser.title' }));
  recording.authentication.credentialRef = 'different-account';
  view.rerender(<RecordingWorkspace state={state} />);
  stage('fill');
  recording.authentication.credentialRef = 'practice-ref';
  recording.authentication.actions = ['username', 'password'];
  delete state.fillCredential;
  state.browser.page = { ...page, frame: { ...page.frame, credentialFillSupported: false } };
  view.rerender(<RecordingWorkspace key="reopened" state={state} />);
  stage('submit');
  fireEvent.load(screen.getByRole('img', { name: 'inspection.browser.snapshot' }));
  await waitFor(() => expect(screen.getByText('inspection.practice.submit')).toBeVisible());
  state.browser.page = { ...page, frame: { ...page.frame, leaseId: 'different', credentialFillSupported: false } };
  view.rerender(<RecordingWorkspace key="reopened" state={state} />);
  stage('unavailable');
  state.browser.page = { ...page, frame: { ...page.frame, credentialFillSupported: false } };
  view.rerender(<RecordingWorkspace key="reopened" state={state} />);
  expect(screen.getByRole('region', { name: 'inspection.browser.recording.title' })).toContainElement(guide());
  recording.captureSteps = [{ type: 'tap', target: 'Elsewhere' }];
  view.rerender(<RecordingWorkspace key="reopened" state={state} />);
  stage('submit');
  state.browser.recordingLoginState = 'complete';
  recording.captureSteps.push({
    type: 'tap',
    target: 'Operator',
    navigation: '/zh-cn/overview',
    sourceOrigin: 'http://practice.hertzbeat.invalid'
  });
  view.rerender(<RecordingWorkspace state={state} />);
  stage('monitors');
  fireEvent.load(screen.getByRole('img', { name: 'inspection.browser.snapshot' }));
  await waitForTourAt('monitors', screen.getByRole('textbox', { name: 'inspection.browser.title' }));
  recording.captureSteps.push({
    type: 'tap',
    target: 'List',
    navigation: '/zh-cn/monitors',
    sourceOrigin: 'http://practice.hertzbeat.invalid'
  });
  view.rerender(<RecordingWorkspace state={state} />);
  stage('stop');
  await waitForTourAt('stop', screen.getByRole('button', { name: 'inspection.browser.recording.stop' }));
  expect(view.container.querySelector('[data-recording-tip]')).toBeNull();
  state.browser.inputBlocked = true;
  view.rerender(<RecordingWorkspace state={state} />);
  expect(guide()).not.toHaveAttribute('data-practice-stage', 'stop');
  expect(tour()).toBeNull();
  expect(page.send).not.toHaveBeenCalled();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it('shows recording capability limits before control is acquired and while recording', () => {
  const state = workspace();
  state.browser.held = false;
  const view = render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.recorder.capability.title')).toBeVisible();
  expect(screen.getByText('inspection.recorder.capability.description')).toBeVisible();
  state.browser.held = true;
  state.draft.content.recording.phase = 'recording';
  view.rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.recorder.capability.description')).toBeVisible();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it('allows saving draft-only actions but blocks return until removed', () => {
  const state = workspace();
  state.dirty = true;
  state.steps = [{ type: 'tap', target: 'Apply', sourceOrigin: 'https://example.org' }];
  const view = render(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.saveSteps' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeDisabled();
  expect(screen.getByText('inspection.recorder.draftOnly')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.return' }));
  expect(state.ready).not.toHaveBeenCalled();
  view.rerender(<RecordingWorkspace state={{ ...state, steps: [{ type: 'tap', target: 'Apply' }] }} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeEnabled();
});

it('keeps tagged foreign or unknown select draft-only but returns initial-origin select', () => {
  const state = workspace();
  state.dirty = true;
  state.steps = [
    {
      type: 'select',
      target: 'Region',
      value: 'North',
      locator: { kind: 'label', name: 'Region' },
      sourceOrigin: 'https://example.org'
    }
  ];
  const view = render(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.saveSteps' })).toBeEnabled();
  state.draft.content.canvas.nodes.unshift({
    id: 'open',
    type: 'openPage',
    data: { targetUrl: 'https://example.org/start' }
  });
  view.rerender(<RecordingWorkspace state={{ ...state }} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeEnabled();
  state.draft.content.canvas.nodes[0]!.data = { targetUrl: 'https://other.org' };
  view.rerender(<RecordingWorkspace state={{ ...state }} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeDisabled();
});

it.each([
  { dirty: true, recovery: false, reason: 'saveDraft' },
  { dirty: false, recovery: true, reason: 'resolveRecovery' },
  { dirty: true, recovery: true, reason: 'resolveRecovery' }
])('explains disabled replay mode for draft state $reason without changing the gate', ({ dirty, recovery, reason }) => {
  const state = workspace();
  state.setReplayProfile = vi.fn();
  state.dirty = dirty;
  state.recovery = recovery;
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('combobox', { name: 'inspection.replayProfile.label' })).toBeDisabled();
  expect(screen.getByText('inspection.replayProfile.' + reason)).toBeInTheDocument();
  expect(state.setReplayProfile).not.toHaveBeenCalled();
});
it('does not invent a draft-save reason for unrelated mode restrictions or a saved review draft', () => {
  const state = workspace();
  state.setReplayProfile = vi.fn();
  state.busy = true;
  const { rerender } = render(<RecordingWorkspace state={state} />);
  expect(screen.queryByText('inspection.replayProfile.saveDraft')).not.toBeInTheDocument();
  expect(screen.queryByText('inspection.replayProfile.resolveRecovery')).not.toBeInTheDocument();
  state.busy = false;
  state.draft.content.recording.phase = 'review';
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('combobox', { name: 'inspection.replayProfile.label' })).not.toBeDisabled();
  expect(screen.queryByText('inspection.replayProfile.saveDraft')).not.toBeInTheDocument();
});

it('requires claim after reload and links both standalone return controls to the source checkpoint in this tab', () => {
  const state = workspace();
  state.writable = false;
  const view = render(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.claim' }));
  expect(state.claim).toHaveBeenCalledOnce();
  view.rerender(<RecordingWorkspace state={{ ...state, writable: true }} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeEnabled();
  const returned = {
    ...state,
    writable: true,
    draft: {
      ...state.draft,
      content: { ...state.draft.content, recording: { ...state.draft.content.recording, phase: 'returned' as const } }
    }
  };
  view.rerender(<RecordingWorkspace state={returned} />);
  expect(screen.queryByRole('button', { name: 'inspection.recorder.return' })).not.toBeInTheDocument();
  expectStandaloneCheckpointLinks(
    view.container,
    `/inspections/new?checkpoint=${state.draft.content.recording.sourceCheckpointId}&recording=${state.draft.id}`
  );
});

it('returns through the editor callback from the embedded header and completed footer', () => {
  const state = workspace();
  const backToEditor = vi.fn();
  state.backToEditor = backToEditor;
  const view = render(<RecordingWorkspace state={state} />);
  const canvas = { name: 'inspection.recorder.openCanvas' };
  expect(screen.queryByRole('link', canvas)).not.toBeInTheDocument();
  fireEvent.click(within(view.container.querySelector('header')!).getByRole('button', canvas));
  expect(backToEditor).toHaveBeenCalledOnce();

  state.draft.content.recording.phase = 'returned';
  view.rerender(<RecordingWorkspace state={state} />);
  expect(screen.queryByRole('link', canvas)).not.toBeInTheDocument();
  fireEvent.click(within(view.container.querySelector('footer')!).getByRole('button', canvas));
  expect(backToEditor).toHaveBeenCalledTimes(2);
  expect(state.ready).not.toHaveBeenCalled();
  expect(state.claim).not.toHaveBeenCalled();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it('normal stopped review has steps without a confirmed-capture action, while pending capture requires it', () => {
  const state = workspace();
  state.target = '';
  state.draft.content.recording.targetNodeId = '';
  state.draft.content.canvas.nodes.push({ id: 'second', type: 'naturalCheck' });
  state.confirmedCapture = false;
  state.captureNeedsReview = false;
  const { rerender } = render(<RecordingWorkspace state={state} />);
  expect(screen.queryByRole('button', { name: 'inspection.recorder.reviewConfirmed' })).not.toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'inspection.browser.recording.destination' })).not.toBeDisabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.saveSteps' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeDisabled();
  expect(document.querySelectorAll('[data-recording-workspace] li > button[aria-expanded]').length).toBe(3);
  state.confirmedCapture = true;
  state.captureNeedsReview = true;
  state.reviewCapture = vi.fn();
  rerender(<RecordingWorkspace state={state} />);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reviewConfirmed' }));
  expect(state.reviewCapture).toHaveBeenCalledOnce();
  state.confirmedCapture = false;
  state.captureNeedsReview = false;
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.queryByRole('button', { name: 'inspection.recorder.reviewConfirmed' })).not.toBeInTheDocument();
});

it('keeps detailed replay restrictions in the existing recording help', async () => {
  const state = workspace();
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <RecordingWorkspace state={state} />
    </ConfigProvider>
  );
  expect(screen.queryByText('inspection.recorder.capability.details')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.help' }));
  await waitFor(() => expect(screen.getByText('inspection.recorder.capability.details')).toBeVisible());
  expect(screen.getByText('inspection.replayProfile.risk')).toBeVisible();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it('directs a closed unsaved authentication session back to the flow, but not an active or saved session', () => {
  const state = workspace();
  state.browser.held = false;
  state.browser.scopes = [];
  state.browser.error = 'WORKSPACE_CLOSED';
  state.error = 'inspection.recorder.browserClosed';
  state.draft.content.recording.errorCode = 'WORKSPACE_CLOSED';
  state.canRestart = false;
  state.draft.content.recording.direct = {
    state: 'closed',
    targetUrl: 'http://localhost/fixture',
    collectorIdentity: 'executor'
  };
  state.draft.content.recording.authentication = { state: 'pending', afterStep: 0 };
  const { rerender } = render(<RecordingWorkspace state={state} />);
  const browser = within(screen.getByRole('region', { name: 'inspection.browser.title' }));
  expect(browser.getByText('inspection.recorder.authentication.restartRequired')).toBeVisible();
  expect(screen.queryByText('inspection.recorder.authentication.pending')).not.toBeInTheDocument();
  expect(screen.queryByText('inspection.recorder.browserClosed')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'inspection.recorder.reopenBrowser' })).not.toBeInTheDocument();
  state.draft.content.recording.authentication.state = 'complete';
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.save' })).toBeDisabled();
  state.draft.content.recording.direct.state = 'started';
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.save' })).toBeEnabled();
  state.draft.content.recording.direct.state = 'closed';
  state.draft.content.recording.authentication.state = 'pending';
  state.error = '';
  delete state.draft.content.recording.errorCode;
  state.browser.error = 'WORKSPACE_OWNER_CONFLICT';
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.getAllByText('inspection.recorder.authentication.restartRequired')).toHaveLength(2);
  expect(screen.getByText('inspection.browser.denied')).toBeInTheDocument();
  state.draft.content.recording.direct.state = 'started';
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.queryByText('inspection.recorder.authentication.restartRequired')).not.toBeInTheDocument();
  expect(screen.getByText('inspection.recorder.authentication.pending')).toBeInTheDocument();
  state.draft.content.recording.direct.state = 'closed';
  state.draft.content.recording.authentication.sessionId = 'saved-session';
  rerender(<RecordingWorkspace state={state} />);
  expect(screen.queryByText('inspection.recorder.authentication.restartRequired')).not.toBeInTheDocument();
  expect(screen.getByText('inspection.recorder.authentication.saved')).toBeInTheDocument();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it('offers credential association after closed completed capture and retains the session choice only while open', () => {
  const state = workspace();
  state.draft.content.recording.direct = {
    state: 'closed',
    targetUrl: 'http://localhost/fixture',
    collectorIdentity: 'executor'
  };
  state.draft.content.recording.authentication = { state: 'complete', afterStep: 0 };
  state.saveCredential = vi.fn();
  const renderDialog = vi.fn(() => <div>Credential choice</div>);
  const view = () => (
    <RecordingWorkspace
      state={state}
      authentication={<RecordingAuthentication state={state} renderCredentialDialog={renderDialog} />}
    />
  );
  const { rerender } = render(view());
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.save' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' }));
  expect(screen.getByText('Credential choice')).toBeInTheDocument();
  expect(state.saveCredential).not.toHaveBeenCalled();
  state.draft.content.recording.authentication = {
    state: 'complete',
    afterStep: 0,
    credentialRef: 'cred:11111111-1111-4111-8111-111111111111@1',
    credentialBindingRef: '',
    readyText: 'Dashboard',
    loginMode: 'ai'
  };
  rerender(view());
  expect(screen.queryByText('Credential choice')).not.toBeInTheDocument();
  expect(screen.getByText('inspection.recorder.authentication.credentialConfigured')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'inspection.recorder.returnAuthenticated' })).toBeEnabled();
});

it('offers pending zero-step account association above both panes and stops only on explicit click', async () => {
  const state = workspace();
  state.steps = [];
  state.draft.content.recording.steps = [];
  state.draft.content.recording.captureSteps = [];
  state.draft.content.recording.phase = 'recording';
  state.draft.content.recording.authentication = { state: 'pending', afterStep: 0 };
  state.saveCredential = vi.fn();
  let finish!: (value: object) => void;
  state.browser.perform = vi.fn().mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const renderDialog = vi.fn(() => <div>Credential fixture dialog</div>);
  const { container } = render(
    <RecordingWorkspace
      state={state}
      authentication={<RecordingAuthentication state={state} renderCredentialDialog={renderDialog} />}
    />
  );
  const button = screen.getByRole('button', { name: /inspection.recorder.authentication.stopAndLinkCredential/ });
  expect(button).toBeEnabled();
  expect(button.closest('[data-pane]')).toBe(container.firstElementChild);
  expect(container.querySelectorAll('.ant-alert')).not.toHaveLength(0);
  expect(state.browser.perform).not.toHaveBeenCalled();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(state.browser.perform).toHaveBeenCalledTimes(1);
  expect(state.browser.perform).toHaveBeenCalledWith('stop');
  expect(renderDialog).not.toHaveBeenCalled();
  finish({});
  expect(await screen.findByText('Credential fixture dialog')).toBeInTheDocument();
});
it.each([undefined, { error: 'WORKSPACE_BUSY' }, { recordingError: 'RECORDING_FAILED' }])(
  'keeps account dialog closed after unsuccessful stop %# and allows retry',
  async reply => {
    const state = workspace();
    state.draft.content.recording.phase = 'recording';
    state.draft.content.recording.authentication = { state: 'pending', afterStep: 0 };
    state.saveCredential = vi.fn();
    state.browser.perform = vi.fn().mockResolvedValue(reply);
    const renderDialog = vi.fn(() => null);
    render(<RecordingAuthentication state={state} renderCredentialDialog={renderDialog} />);
    fireEvent.click(screen.getByRole('button', { name: /inspection.recorder.authentication.stopAndLinkCredential/ }));
    expect(await screen.findByText('inspection.recorder.authentication.stopFailed')).toBeInTheDocument();
    expect(renderDialog).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /inspection.recorder.authentication.stopAndLinkCredential/ })
      ).toBeEnabled()
    );
  }
);
it('describes configured credentials as unverified info rather than a successful login', () => {
  const state = workspace();
  state.draft.content.recording.authentication = { state: 'configured', afterStep: 0, credentialRef: 'cred:fixture@1' };
  const { container } = render(<RecordingAuthentication state={state} />);
  expect(screen.getByText('inspection.recorder.authentication.credentialConfigured')).toBeInTheDocument();
  expect(container.querySelector('.ant-alert-info')).toBeInTheDocument();
  expect(container.querySelector('.ant-alert-success')).not.toBeInTheDocument();
});

it('allows stopping through background frame activity but respects blocked browser input', () => {
  const state = workspace();
  state.draft.content.recording.phase = 'recording';
  state.draft.content.recording.authentication = { state: 'pending', afterStep: 0 };
  state.saveCredential = vi.fn();
  state.busy = true;
  state.browser.inputBlocked = false;
  const { rerender } = render(<RecordingAuthentication state={state} renderCredentialDialog={() => null} />);
  expect(
    screen.getByRole('button', { name: /inspection.recorder.authentication.stopAndLinkCredential/ })
  ).toBeEnabled();
  state.browser.inputBlocked = true;
  rerender(<RecordingAuthentication state={state} renderCredentialDialog={() => null} />);
  expect(
    screen.getByRole('button', { name: /inspection.recorder.authentication.stopAndLinkCredential/ })
  ).toBeDisabled();
});

it.each(['recording', 'returned'] as const)('offers explicit replay profile selection during %s', phase => {
  const state = workspace();
  state.draft.content.recording.phase = phase;
  state.setReplayProfile = vi.fn();
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByRole('combobox', { name: 'inspection.replayProfile.label' })).toBeEnabled();
});

it('opens a fresh direct workspace on the browser pane at narrow widths', () => {
  const state = workspace();
  state.steps = [];
  Object.assign(state.draft.content.recording, { phase: 'idle', direct: { state: 'started', initialClaim: true } });
  const { container } = render(<RecordingWorkspace state={state} />);
  expect(container.querySelector('[data-recording-workspace]')).toHaveAttribute('data-pane', 'browser');
});

function liveDirectRecording() {
  const state = workspace();
  state.steps = [];
  state.target = '';
  const recording = state.draft.content.recording;
  recording.phase = 'recording';
  recording.targetNodeId = '';
  recording.direct = {
    state: 'started',
    initialClaim: true,
    targetUrl: 'https://example.org',
    collectorIdentity: 'main'
  };
  return state;
}

it('shows the empty stop result and lets the operator record again without returning an empty candidate', () => {
  const state = liveDirectRecording();
  const { container, rerender } = render(<RecordingWorkspace state={state} />);
  const workbench = container.querySelector('[data-recording-workspace]');
  expect(screen.getByText('inspection.recorder.direct.firstStep')).toBeVisible();
  expect(screen.queryByText('inspection.recorder.saved')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.recording.stop' }));
  expect(workbench).toHaveAttribute('data-pane', 'browser');
  state.draft.content.recording.phase = 'idle';
  rerender(<RecordingWorkspace state={state} />);
  expect(workbench).toHaveAttribute('data-pane', 'steps');
  expect(screen.getByText('inspection.recorder.direct.emptySteps')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'inspection.recorder.direct.sendToCanvas' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.recording.start' }));
  expect(vi.mocked(state.browser.perform).mock.calls).toEqual([['stop'], ['record']]);
  expect(state.ready).not.toHaveBeenCalled();
});

it('opens recorded steps after stop and waits for a keyboard-selected destination before sending to the canvas', async () => {
  const state = liveDirectRecording();
  const recording = state.draft.content.recording;
  state.draft.content.canvas.nodes.push({ id: 'second', type: 'naturalCheck' });
  recording.originAware = true;
  recording.captureSteps = [
    {
      type: 'scroll',
      target: 'Page',
      x: 0,
      y: 180,
      locator: { kind: 'page', name: 'Page' },
      sourceOrigin: 'https://example.org'
    }
  ];
  const { container, rerender } = render(<RecordingWorkspace state={state} />);
  const workbench = container.querySelector('[data-recording-workspace]');
  const browser = screen.getByRole('region', { name: 'inspection.browser.title' });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.recording.stop' }));
  state.steps = recording.captureSteps;
  recording.steps = state.steps;
  recording.captureSteps = [];
  recording.phase = 'review';
  rerender(<RecordingWorkspace state={state} />);
  expect(workbench).toHaveAttribute('data-pane', 'steps');
  expect(screen.getByRole('region', { name: 'inspection.browser.title' })).toBe(browser);
  expect(screen.queryByRole('button', { name: 'inspection.recorder.reviewConfirmed' })).not.toBeInTheDocument();
  const send = screen.getByRole('button', { name: 'inspection.recorder.direct.sendToCanvas' });
  expect(send).toBeDisabled();
  expect(screen.getByText('inspection.recorder.direct.chooseCheck')).toBeVisible();
  const check = screen.getByRole('combobox', { name: 'inspection.browser.recording.destination' });
  check.focus();
  fireEvent.keyDown(check, { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 });
  await waitFor(() => expect(check).toHaveAttribute('aria-expanded', 'true'));
  fireEvent.keyDown(check, { key: 'Enter', code: 'Enter', keyCode: 13 });
  expect(state.change).toHaveBeenCalledWith(state.steps, 'check');
  state.target = 'check';
  state.dirty = true;
  rerender(<RecordingWorkspace state={state} />);
  expect(send).toBeEnabled();
  expect(send).toHaveClass('ant-btn-primary');
  expect(screen.getByText('inspection.recorder.direct.returnHint')).toBeVisible();
  expect(state.ready).not.toHaveBeenCalled();
  fireEvent.click(send);
  expect(state.ready).toHaveBeenCalledOnce();
  expect(state.browser.perform).toHaveBeenCalledExactlyOnceWith('stop');
});

it('keeps draft editing available when the source canvas has no destination check', () => {
  const state = workspace();
  state.draft.content.canvas.nodes = [];
  state.dirty = true;
  render(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.recorder.direct.noChecks')).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'inspection.browser.recording.destination' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.return' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.saveSteps' }));
  expect(state.save).toHaveBeenCalledOnce();
  expect(state.ready).not.toHaveBeenCalled();
});

const initialSite = 'https://the-internet.herokuapp.com';

function savedClickReview(): RecordingWorkspaceView {
  const state = workspace();
  const { canvas, recording } = state.draft.content;
  canvas.nodes.unshift({ id: 'open', type: 'openPage', data: { targetUrl: initialSite + '/add_remove_elements/' } });
  recording.direct = { state: 'closed', targetUrl: initialSite, collectorIdentity: 'main' };
  recording.originAware = true;
  state.steps = [
    {
      type: 'tap',
      target: 'Add Element',
      locator: { kind: 'role', role: 'button', name: 'Add Element' },
      sourceOrigin: initialSite
    }
  ];
  recording.steps = state.steps;
  state.browser.held = false;
  state.browser.scopes = [];
  state.setReplayProfile = vi.fn();
  return state;
}

it('reviews the actual practice site and operation before granting replay', async () => {
  const state = savedClickReview();
  const origin = 'http://practice.hertzbeat.invalid';
  const url = origin + '/en-us/';
  state.draft.content.canvas.nodes[0]!.data = { targetUrl: url };
  state.draft.content.recording.direct!.targetUrl = url;
  state.draft.content.recording.reviewAssertion = { type: 'assertText', target: 'edge-gateway' };
  state.steps[0] = {
    type: 'tap',
    target: 'Open monitor list',
    sourceOrigin: origin,
    locator: { kind: 'role', role: 'link', name: 'Open monitor list' }
  };
  state.draft.content.recording.steps = state.steps;
  const view = render(<RecordingWorkspace state={state} />);
  await waitFor(() =>
    expect(document.querySelector('[data-practice-tour]')).toHaveAttribute('data-practice-tour', 'replay')
  );
  fireEvent.click(
    within(view.container.querySelector('footer')!).getByRole('button', {
      name: 'inspection.recorder.direct.reviewReplay'
    })
  );
  const dialog = within(await screen.findByRole('dialog', { name: 'inspection.practice.replayTitle' }));
  expect(await dialog.findByText('inspection.recorder.tips.consent')).toHaveAttribute(
    'data-practice-tour',
    'allow-replay'
  );
  expect(document.querySelectorAll('[data-practice-tour]')).toHaveLength(1);
  expect(dialog.getByText(/inspection.recorder.action.tap.*Open monitor list/)).toBeInTheDocument();
  expect(dialog.getByText('inspection.replayProfile.risk').closest('details')).not.toHaveAttribute('open');
  expect(state.setReplayProfile).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'inspection.practice.allowReplay' }));
  expect(state.setReplayProfile).toHaveBeenCalledExactlyOnceWith('authorized-site-v1');
  expect(state.ready).not.toHaveBeenCalled();
});

it('reviews the real site and saved click at the return action, then waits for a separate send', async () => {
  const state = savedClickReview();
  const subject = () => (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <RecordingWorkspace state={state} />
    </ConfigProvider>
  );
  const view = render(subject());
  const footer = within(view.container.querySelector('footer')!);
  const tip = () =>
    [...document.querySelectorAll<HTMLElement>('[data-recording-tip]')].map(item => item.dataset.recordingTip);
  const review = () => footer.getByRole('button', { name: 'inspection.recorder.direct.reviewReplay' });
  const send = () => footer.queryByRole('button', { name: 'inspection.recorder.direct.sendToCanvas' });
  state.draft.content.recording.reviewAssertion = { type: 'assertText', target: 'Element added' };
  view.rerender(subject());
  expect(tip()).toEqual(['replay']);
  expect(review()).toHaveClass('ant-btn-primary');
  expect(footer.queryByText('inspection.recorder.draftOnly')).not.toBeInTheDocument();
  expect(state.setReplayProfile).not.toHaveBeenCalled();
  fireEvent.click(review());
  let dialog = within(await screen.findByRole('dialog', { name: 'inspection.replayProfile.authorized' }));
  await waitFor(() => expect(dialog.getByText('inspection.replayProfile.target' + initialSite)).toBeVisible());
  expect(dialog.getByText(/Add Element/)).toBeVisible();
  expect(dialog.getByText('inspection.replayProfile.risk')).toBeVisible();
  expect(tip()).toEqual(['consent']);
  expect(dialog.getByRole('button', { name: 'inspection.replayProfile.accept' }).parentElement).toContainElement(
    document.querySelector('[data-recording-tip]')
  );
  fireEvent.click(dialog.getByRole('button', { name: /close/i }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(state.setReplayProfile).not.toHaveBeenCalled();
  fireEvent.click(review());
  dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'inspection.replayProfile.accept' }));
  expect(state.setReplayProfile).toHaveBeenCalledExactlyOnceWith('authorized-site-v1');
  expect(send()).not.toBeInTheDocument();
  expect(state.ready).not.toHaveBeenCalled();
  const open = state.draft.content.canvas.nodes[0]!;
  open.data = { ...open.data, replayProfile: 'authorized-site-v1' };
  view.rerender(subject());
  expect(tip()).toEqual(['prepare']);
  expect(send()).toBeEnabled();
  fireEvent.click(send()!);
  expect(state.ready).toHaveBeenCalledOnce();
  expect(state.browser.perform).not.toHaveBeenCalled();
  state.draft.content.recording.returnId = 'prepared';
  state.draft.content.recording.phase = 'returned';
  view.rerender(subject());
  expect(tip()).toEqual(['editor']);
  const completed = within(view.container.querySelector('footer')!);
  expect(completed.getByText('inspection.reviewAssertion.returned')).toBeVisible();
  expect(completed.getByRole('link', { name: 'inspection.recorder.openCanvas' })).toHaveAttribute(
    'href',
    expect.stringContaining('checkpoint=')
  );
  state.draft.content.recording.phase = 'imported';
  view.rerender(subject());
  expect(completed.getByText('inspection.reviewAssertion.imported')).toBeVisible();
});

it.each([
  ['a foreign click', { type: 'tap', target: 'Other', sourceOrigin: 'https://other.example' }],
  ['a missing origin', { type: 'tap', target: 'Unknown' }],
  ['a click without a locator', { type: 'tap', target: 'Unresolved', sourceOrigin: initialSite }],
  [
    'a tagged key',
    {
      type: 'key',
      target: 'Search',
      key: 'Enter',
      locator: { kind: 'label', name: 'Search' },
      sourceOrigin: initialSite
    }
  ],
  [
    'a sensitive input',
    {
      type: 'input',
      target: 'Password',
      value: '',
      locator: { kind: 'label', name: 'Password' },
      sourceOrigin: initialSite
    }
  ],
  [
    'a foreign scroll',
    {
      type: 'scroll',
      target: 'Page',
      x: 0,
      y: 20,
      locator: { kind: 'page', name: 'Page' },
      sourceOrigin: 'https://other.example'
    }
  ],
  [
    'a foreign arrival',
    { type: 'navigate', target: '/next', sourceOrigin: initialSite, navigationOrigin: 'https://other.example' }
  ]
] as const)('keeps a mixed capture with %s draft-only in the return footer', (_, step) => {
  const state = savedClickReview();
  state.steps = [...state.steps, step];
  const view = render(<RecordingWorkspace state={state} />);
  const footer = within(view.container.querySelector('footer')!);
  expect(footer.queryByRole('button', { name: 'inspection.recorder.direct.reviewReplay' })).not.toBeInTheDocument();
  expect(footer.getByRole('button', { name: 'inspection.recorder.direct.sendToCanvas' })).toBeDisabled();
  expect(footer.getByText('inspection.recorder.draftOnly')).toBeVisible();
  expect(state.setReplayProfile).not.toHaveBeenCalled();
});

it('requires saved edits, ownership, a destination and resolved capture before the footer can open replay review', () => {
  const state = savedClickReview();
  const view = render(<RecordingWorkspace state={state} />);
  const footer = within(view.container.querySelector('footer')!);
  const review = () => footer.getByRole('button', { name: 'inspection.recorder.direct.reviewReplay' });
  for (const blocked of [
    { dirty: true },
    { writable: false },
    { recovery: true },
    { busy: true },
    { captureNeedsReview: true },
    { target: '' }
  ]) {
    view.rerender(<RecordingWorkspace state={{ ...state, ...blocked }} />);
    expect(review()).toBeDisabled();
    fireEvent.click(review());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  }
  view.rerender(<RecordingWorkspace state={{ ...state, dirty: true }} />);
  expect(footer.getByRole('button', { name: 'inspection.recorder.saveSteps' })).toBeEnabled();
  expect(footer.getByText('inspection.recorder.direct.saveBeforeReview')).toBeVisible();
  expect(state.setReplayProfile).not.toHaveBeenCalled();
});

it('requires an independent canvas origin even when the direct URL and recorded click agree', () => {
  const state = savedClickReview();
  state.draft.content.canvas.nodes = state.draft.content.canvas.nodes.filter(node => node.type !== 'openPage');
  const view = render(<RecordingWorkspace state={state} />);
  const footer = within(view.container.querySelector('footer')!);
  expect(footer.queryByRole('button', { name: 'inspection.recorder.direct.reviewReplay' })).not.toBeInTheDocument();
  expect(footer.getByRole('button', { name: 'inspection.recorder.direct.sendToCanvas' })).toBeDisabled();
  expect(footer.getByText('inspection.recorder.draftOnly')).toBeVisible();
});

it('fences an open replay confirmation when ownership or the reviewed steps change', async () => {
  const state = savedClickReview();
  const view = render(<RecordingWorkspace state={state} />);
  const footer = within(view.container.querySelector('footer')!);
  fireEvent.click(footer.getByRole('button', { name: 'inspection.recorder.direct.reviewReplay' }));
  const dialog = within(await screen.findByRole('dialog'));
  view.rerender(<RecordingWorkspace state={{ ...state, writable: false }} />);
  const accept = dialog.getByRole('button', { name: 'inspection.replayProfile.accept' });
  expect(accept).toBeDisabled();
  fireEvent.click(accept);
  state.steps = [
    {
      type: 'check',
      target: 'Option',
      locator: { kind: 'label', name: 'Option' },
      checked: true,
      sourceOrigin: initialSite
    }
  ];
  state.draft.content.recording.steps = state.steps;
  view.rerender(<RecordingWorkspace state={state} />);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(footer.getByRole('button', { name: 'inspection.recorder.direct.reviewReplay' })).toBeEnabled();
  expect(state.setReplayProfile).not.toHaveBeenCalled();
  expect(state.ready).not.toHaveBeenCalled();
});

it('edits a saved closed recording by hand and shows its saved assertion before import', async () => {
  const state = workspace();
  state.browser.held = false;
  state.draft.content.recording.direct = {
    state: 'closed',
    collectorIdentity: 'executor',
    targetUrl: 'https://shop.example'
  };
  state.draft.content.canvas.nodes[0]!.data = { assertionMode: 'assertText' };
  state.saveAssertion = vi.fn().mockResolvedValue(true);
  const view = render(<RecordingWorkspace state={state} />);
  const tip = () =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-recording-tip]'), node => node.dataset.recordingTip);
  expect(tip()).toEqual(['assertion']);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.reviewAssertion.add' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.queryByRole('button', { name: 'inspection.reviewAssertion.pick' })).toBeNull();
  const text = dialog.getByRole('textbox', { name: 'inspection.assertionTarget.assertText' });
  state.browser.error = 'WORKSPACE_CLOSED';
  view.rerender(<RecordingWorkspace state={state} />);
  expect(tip()).toEqual(['expectation']);
  fireEvent.change(text, { target: { value: 'Payment accepted' } });
  expect(tip()).toEqual(['save']);
  expect(dialog.getByRole('button', { name: 'inspection.reviewAssertion.save' }).parentElement).toContainElement(
    document.querySelector('[data-recording-tip]')
  );
  fireEvent.click(dialog.getByRole('button', { name: 'inspection.reviewAssertion.save' }));
  const assertion = { type: 'assertText', target: 'Payment accepted' } as const;
  expect(state.saveAssertion).toHaveBeenCalledWith('check', assertion);
  state.draft.content.recording.reviewAssertion = assertion;
  view.rerender(<RecordingWorkspace state={state} />);
  expect(await screen.findByText('Payment accepted')).toBeVisible();
  await waitFor(() => expect(tip()).toEqual(['prepare']));
  fireEvent.click(screen.getByRole('button', { name: 'inspection.reviewAssertion.edit' }));
  expect(
    within(await screen.findByRole('dialog')).getByRole('textbox', { name: 'inspection.assertionTarget.assertText' })
  ).toHaveValue(assertion.target);
  expect(state.ready).not.toHaveBeenCalled();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

function assertionPicker(practice = false) {
  const state = workspace();
  state.draft.content.canvas.nodes[0]!.data = {
    assertionMode: 'assertText',
    assertText: practice ? '' : 'Keep manual text'
  };
  if (practice) {
    const targetUrl = 'http://practice.hertzbeat.invalid/en-us/';
    state.draft.content.canvas.nodes.push({ id: 'open', type: 'openPage', data: { targetUrl } });
    state.draft.content.recording.direct = { state: 'started', collectorIdentity: 'main', targetUrl };
  }
  const frame = {
    id: 'page-one',
    leaseId: '44444444-4444-4444-8444-444444444444',
    sequence: 73,
    width: 800,
    height: 600,
    interactive: true,
    image: 'eA=='
  } as const;
  const send = vi.fn();
  const pick = vi.fn<NonNullable<Extract<NonNullable<typeof state.browser.page>, { status: 'live' }>['pick']>>();
  state.browser.page = { status: 'live', frame, pick, send, refresh: vi.fn() };
  state.saveAssertion = vi.fn().mockResolvedValue(true);
  const view = render(<RecordingWorkspace state={state} />, {
    wrapper: ({ children }) => <ConfigProvider theme={{ token: { motion: false } }}>{children}</ConfigProvider>
  });
  fireEvent.click(
    screen.getByRole('button', {
      name: practice ? 'inspection.reviewAssertion.add' : 'inspection.reviewAssertion.edit'
    })
  );
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'inspection.reviewAssertion.pick' }));
  fireEvent.load(dialog.getByRole('img', { name: 'inspection.browser.snapshot' }));
  const preview = dialog.getByRole('button', { name: 'inspection.reviewAssertion.pickPoint' });
  vi.spyOn(preview, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 10, 400, 300));
  return {
    state,
    dialog,
    pick,
    send,
    frame,
    view,
    click: () => fireEvent.click(preview, { clientX: 47, clientY: 34, detail: 1 })
  };
}

it('inspects a point without remote input and requires acceptance and save to use its suggestion', async () => {
  const { dialog, click, pick, send, state, frame } = assertionPicker();
  pick.mockResolvedValue({ selector: '#receipt', text: 'Receipt complete' });
  click();
  const suggestion = await dialog.findByText('#receipt');
  expect(pick).toHaveBeenCalledWith(frame, { x: 54, y: 48 });
  expect(dialog.getByRole('textbox', { name: 'inspection.assertionTarget.assertText' })).toHaveValue(
    'Keep manual text'
  );
  fireEvent.click(within(suggestion.parentElement!).getByRole('button', { name: 'inspection.reviewAssertion.use' }));
  expect(dialog.getByRole('textbox', { name: 'inspection.assertionTarget.assertElement' })).toHaveValue('#receipt');
  expect(state.saveAssertion).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'inspection.reviewAssertion.save' }));
  expect(state.saveAssertion).toHaveBeenCalledWith('check', { type: 'assertElement', target: '#receipt' });
  expect(send).not.toHaveBeenCalled();
  expect(state.browser.perform).not.toHaveBeenCalled();
});

it('guides only the active practice assertion dialog through manual fallback, live selection, acceptance and save', async () => {
  const { dialog, click, pick, send, state } = assertionPicker(true);
  const tip = () => document.querySelector('.ant-tour [data-practice-tour]');
  await waitFor(() => expect(tip()).toHaveAttribute('data-practice-tour', 'pick-point'));
  expect(document.querySelectorAll('[data-practice-tour]')).toHaveLength(1);
  pick.mockResolvedValueOnce(undefined);
  click();
  await waitFor(() => expect(tip()).toHaveAttribute('data-practice-tour', 'manual'));
  pick.mockResolvedValueOnce({ selector: '#monitor', text: 'edge-gateway' });
  click();
  await waitFor(() => expect(tip()).toHaveAttribute('data-practice-tour', 'accept-text'));
  const uses = dialog.getAllByRole('button', { name: 'inspection.reviewAssertion.use' });
  expect(uses[0]).toHaveAttribute('data-practice-tour-active', 'accept-text');
  fireEvent.click(uses[0]!);
  expect(dialog.getByRole('textbox', { name: 'inspection.assertionTarget.assertText' })).toHaveValue('edge-gateway');
  await waitFor(() => expect(tip()).toHaveAttribute('data-practice-tour', 'save-assertion'));
  expect(state.saveAssertion).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'inspection.reviewAssertion.save' }));
  expect(state.saveAssertion).toHaveBeenCalledExactlyOnceWith('check', { type: 'assertText', target: 'edge-gateway' });
  expect(send).not.toHaveBeenCalled();
  expect(state.ready).not.toHaveBeenCalled();
});

it.each(['masked', 'page', 'writer', 'editor', 'manual edit'])(
  'keeps manual input and fences pick receipts on %s',
  async change => {
    const { dialog, click, pick, send, state, view } = assertionPicker();
    let finish!: (target: { text: string } | undefined) => void;
    pick.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    click();
    const field = () => dialog.getByRole('textbox', { name: 'inspection.assertionTarget.assertText' });
    if (change === 'page' && state.browser.page?.status === 'live')
      state.browser.page.frame = { ...state.browser.page.frame, id: 'page-two' };
    if (change === 'writer') state.writable = false;
    if (change === 'editor')
      fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'common.cancel' }).at(-1)!);
    if (change === 'manual edit') fireEvent.change(field(), { target: { value: 'Typed instead' } });
    view.rerender(<RecordingWorkspace state={state} />);
    await act(() => Promise.resolve(finish(change === 'masked' ? undefined : { text: 'Late pick' })));
    if (change === 'masked')
      await waitFor(() => expect(dialog.getByText('inspection.reviewAssertion.manual')).toBeVisible());
    expect(screen.queryByText('Late pick')).toBeNull();
    if (change !== 'editor')
      expect(field()).toHaveValue(change === 'manual edit' ? 'Typed instead' : 'Keep manual text');
    expect(state.saveAssertion).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  }
);

it('puts a single expectation and its saved choice above the timeline without a one-option chooser', () => {
  const state = workspace();
  const recording = state.draft.content.recording;
  recording.reviewAssertion = { type: 'assertRequest', target: '/orders', value: '204' };
  const view = render(<RecordingWorkspace state={state} />);
  expect(screen.queryByRole('combobox', { name: 'inspection.browser.recording.destination' })).toBeNull();
  const region = within(screen.getByRole('group', { name: 'inspection.reviewAssertion.expected' }));
  expect(region.getByRole('button', { name: 'inspection.reviewAssertion.edit' })).toBeEnabled();
  expect(region.getByText('/orders')).toBeVisible();
  expect(region.getByText(/204/)).toBeVisible();
  recording.phase = 'returned';
  view.rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.reviewAssertion.returned')).toBeVisible();
  recording.phase = 'imported';
  view.rerender(<RecordingWorkspace state={state} />);
  expect(screen.getByText('inspection.reviewAssertion.imported')).toBeVisible();
});
