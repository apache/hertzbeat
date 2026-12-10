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
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App, ConfigProvider } from 'antd';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { RecordingWorkspace } from './recording-workspace';
import { RecordingAuthentication } from './recording-authentication';
import { RecordingCredentialDialogPage } from '../pages/recording-credential-dialog';
import { saveRecordingCredential } from '../controller/recording-credential-save';
import { prepareRecordingReturn } from '../model/recording-return';
const api = vi.hoisted(() => ({ catalog: vi.fn(), create: vi.fn(), authorize: vi.fn(), bind: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('../../credentials/api/credential-api', () => ({
  loadCredentials: api.catalog,
  saveCredential: api.create,
  loadCredentialRevision: vi.fn(),
  revokeCredential: vi.fn(),
  authorizeCredentialTarget: api.authorize,
  revokeCredentialTarget: vi.fn()
}));
vi.mock('../api/recording-workspace-api', () => ({ bindRecordingCredential: api.bind, loadRecording: vi.fn() }));
afterEach(cleanup);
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

it('walks pending zero-action recording through stop, private credential editor, configured and login-only return', async () => {
  const state = workspace();
  state.steps = [];
  const canvas = {
    nodes: [
      { id: 'open', type: 'openPage', data: { targetUrl: 'https://fixture.invalid/login' } },
      { id: 'ready', type: 'pageReady', data: { readyText: 'Ready' } },
      { id: 'check', type: 'naturalCheck', data: { prompt: 'Expected', modelProfile: 'vision' } }
    ],
    edges: [
      { sourceNodeID: 'open', targetNodeID: 'ready' },
      { sourceNodeID: 'ready', targetNodeID: 'check' }
    ]
  };
  state.draft.content.canvas = canvas;
  state.draft.content.recording.phase = 'recording';
  state.draft.content.recording.authentication = {
    state: 'pending',
    afterStep: 0,
    actions: ['username', 'password', 'submit']
  };
  const account = {
    id: '00000000-0000-4000-8000-000000000001',
    reference: 'cred:00000000-0000-4000-8000-000000000001@1',
    version: 1,
    name: 'Synthetic login',
    kind: 'WEB_LOGIN',
    targetOrigin: '',
    accountMask: 's***',
    revoked: false,
    updatedAt: 1,
    bindings: [] as Array<{ reference: string; targetOrigin: string; revoked: boolean }>
  };
  const grant = {
    reference: 'grant:00000000-0000-4000-8000-000000000001',
    targetOrigin: 'https://fixture.invalid',
    revoked: false
  };
  let created = false;
  api.catalog.mockImplementation(() => Promise.resolve({ encryptionReady: true, items: created ? [account] : [] }));
  api.create.mockImplementation(() => {
    created = true;
    return Promise.resolve(account);
  });
  api.authorize.mockImplementation(() => {
    account.bindings = [grant];
    return Promise.resolve(grant);
  });
  api.bind.mockImplementation((_id, input) =>
    Promise.resolve({
      ...state.draft,
      revision: state.draft.revision + 1,
      content: {
        ...state.draft.content,
        recording: {
          ...state.draft.content.recording,
          phase: 'review',
          authentication: {
            ...state.draft.content.recording.authentication,
            state: 'configured',
            afterStep: 0,
            credentialRef: input.credentialRef,
            credentialBindingRef: input.credentialBindingRef,
            loginMode: input.loginMode,
            readyText: input.readyText
          }
        }
      }
    })
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const content = () => (
    <QueryClientProvider client={client}>
      <App>
        <ConfigProvider theme={{ token: { motion: false } }}>
          <RecordingWorkspace
            state={state}
            authentication={
              <RecordingAuthentication
                state={state}
                renderCredentialDialog={props => <RecordingCredentialDialogPage {...props} />}
              />
            }
          />
        </ConfigProvider>
      </App>
    </QueryClientProvider>
  );
  let redraw = () => {};
  state.browser.perform = vi.fn(() => {
    state.draft.content.recording.phase = 'idle';
    redraw();
    return Promise.resolve({ steps: [], recordingAuthentication: { state: 'pending' as const, afterStep: 0 } });
  });
  state.saveCredential = input =>
    saveRecordingCredential(
      {
        clientId: 'client',
        writable: true,
        blocked: () => false,
        current: () => state.draft,
        publish: draft => {
          state.draft = draft;
          redraw();
        }
      },
      input
    );
  const imported = vi.fn();
  state.ready = vi.fn(() => {
    const candidate = structuredClone(state.draft);
    candidate.content.recording.phase = 'returned';
    candidate.content.recording.returnId = 'login-receipt';
    imported(prepareRecordingReturn(candidate, { name: candidate.content.name, canvas }, candidate.baseDraftVersion));
    return Promise.resolve();
  });
  const view = render(content());
  redraw = () => view.rerender(content());
  const stepsPane = within(screen.getByRole('region', { name: 'inspection.browser.recording.title' }));
  expect(stepsPane.getByRole('heading', { name: 'inspection.node.signIn' })).toBeInTheDocument();
  expect(
    stepsPane.getByRole('button', { name: 'inspection.recorder.authentication.stopAndLinkCredential' })
  ).toBeEnabled();
  expect(stepsPane.queryByText('inspection.browser.recording.empty')).not.toBeInTheDocument();
  expect(state.browser.perform).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.authentication.stopAndLinkCredential' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'credentials.create' })).toBeEnabled());
  expect(state.draft.content.recording.authentication?.state).toBe('pending');
  fireEvent.click(screen.getByRole('button', { name: 'credentials.create' }));
  for (const [field, value] of [
    ['name', 'Synthetic login'],
    ['username', 'synthetic-account'],
    ['password', 'synthetic-private-value']
  ])
    fireEvent.change(screen.getByLabelText(`credentials.${field}`), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'credentials.authorizeTarget' })).toBeEnabled());
  expect(api.authorize).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'credentials.authorizeTarget' }));
  fireEvent.click(await screen.findByText('OK'));
  await waitFor(() => expect(api.authorize).toHaveBeenCalledOnce());
  fireEvent.change(screen.getByLabelText('credentials.login.readyText'), { target: { value: 'Dashboard' } });
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'inspection.recorder.authentication.linkCredential' }));
  await waitFor(() => expect(state.draft.content.recording.authentication?.state).toBe('configured'));
  expect(stepsPane.getByText('inspection.recorder.authentication.credentialConfigured')).toBeInTheDocument();
  expect(stepsPane.getByText('inspection.recorder.authentication.actions.password')).toBeInTheDocument();
  expect(stepsPane.queryByText('inspection.browser.recording.empty')).not.toBeInTheDocument();
  expect(JSON.stringify(api.bind.mock.calls)).not.toContain('synthetic-private-value');
  expect(JSON.stringify(state.draft)).not.toContain('synthetic-account');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.returnLogin' }));
  expect(imported).toHaveBeenCalledOnce();
  const result = imported.mock.calls[0]![0];
  expect(result.after.canvas.nodes.filter((node: { type: string }) => node.type === 'signIn')).toHaveLength(1);
  expect(result.after.canvas.nodes.some((node: { type: string }) => node.type === 'stepGroup')).toBe(false);
  expect(state.browser.perform).toHaveBeenCalledExactlyOnceWith('stop');
});

it('keeps the ordinary empty state when no sign-in has been detected', () => {
  const state = workspace();
  state.steps = [];
  render(<RecordingWorkspace state={state} />);
  const pane = within(screen.getByRole('region', { name: 'inspection.browser.recording.title' }));
  expect(pane.queryByRole('heading', { name: 'inspection.node.signIn' })).not.toBeInTheDocument();
  expect(pane.getByText('inspection.browser.recording.empty')).toBeInTheDocument();
});

it('keeps the login row in the steps pane for a retained saved session and mobile tabs', () => {
  const state = workspace();
  state.steps = [];
  state.draft.content.recording.authentication = {
    state: 'complete',
    afterStep: 0,
    sessionId: 'saved-session',
    sessionName: 'Synthetic saved session'
  };
  render(<RecordingWorkspace state={state} />);
  const pane = within(screen.getByRole('region', { name: 'inspection.browser.recording.title' }));
  expect(pane.getByRole('heading', { name: 'inspection.node.signIn' })).toBeInTheDocument();
  expect(pane.getByText('inspection.recorder.authentication.saved')).toBeInTheDocument();
  expect(pane.getByText('common.actions')).toBeInTheDocument();
  expect(pane.queryByText('inspection.browser.recording.empty')).not.toBeInTheDocument();
  const [tab, browserTab] = screen.getAllByRole('tab', { hidden: true });
  expect(tab).toHaveTextContent('1');
  fireEvent.click(browserTab!);
  fireEvent.click(tab!);
  expect(tab).toHaveAttribute('aria-selected', 'true');
  expect(pane.getByText('Synthetic saved session')).toBeInTheDocument();
});

it('shows observed login input actions without inventing business steps or enabling replay', () => {
  const state = workspace();
  state.steps = [];
  state.draft.content.recording.phase = 'recording';
  state.draft.content.recording.authentication = {
    state: 'pending',
    afterStep: 0,
    actions: ['username', 'password', 'verification', 'submit', 'buttonClick', 'privateInput']
  };
  const view = render(<RecordingWorkspace state={state} />);
  const pane = within(screen.getByRole('region', { name: 'inspection.browser.recording.title' }));
  const actions = within(pane.getByRole('list', { name: 'inspection.recorder.authentication.actions.title' }));
  expect(actions.getAllByRole('listitem')).toHaveLength(6);
  for (const action of ['username', 'password', 'verification', 'submit', 'buttonClick', 'privateInput'])
    expect(actions.getByText(`inspection.recorder.authentication.actions.${action}`)).toBeInTheDocument();
  expect(pane.getByText('inspection.recorder.authentication.actions.explanation')).toBeInTheDocument();
  expect(state.steps).toEqual([]);
  expect(state.browser.perform).not.toHaveBeenCalled();
  state.draft.content.recording.authentication = { state: 'pending', afterStep: 0 };
  view.rerender(<RecordingWorkspace state={state} />);
  expect(
    pane.queryByRole('list', { name: 'inspection.recorder.authentication.actions.title' })
  ).not.toBeInTheDocument();
});

it('keeps a read-only recording connection out of the account picker and fill path', () => {
  const state = workspace();
  state.writable = false;
  state.browser.held = false;
  state.draft.content.recording.phase = 'recording';
  state.draft.content.recording.authentication = { state: 'pending', afterStep: 0 };
  state.saveCredential = vi.fn();
  const dialog = vi.fn(() => null);
  render(<RecordingAuthentication state={state} renderCredentialDialog={dialog} />);
  expect(screen.getByText('inspection.recorder.claimRecordingHint')).toBeVisible();
  const legacy = screen.getByRole('button', { name: 'inspection.recorder.authentication.stopAndLinkCredential' });
  expect(legacy).toBeDisabled();
  fireEvent.click(legacy);
  expect(screen.queryByRole('button', { name: 'inspection.recorder.fill.action' })).toBeNull();
  expect(state.browser.perform).not.toHaveBeenCalled();
  expect(dialog).not.toHaveBeenCalled();
});
