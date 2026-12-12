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
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import en from '@/assets/i18n/en-us.json';
import * as http from '@/core/http/api-message';
import { buildInspectionRecordingPath, inspectionRoutePaths } from '@/shared/navigation/app-paths';
import { InspectionRecordingPanel, InspectionRecordingWorkspacePage } from './inspection-recording-workspace-page';

vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({ session: { workspaceId: 'test', username: 'operator', roles: ['ADMIN'] } })
}));
vi.mock('@/features/browser-domain-policy', () => ({ BrowserDomainApprovals: () => null }));
vi.mock('@/platform/neko', () => ({
  NekoViewer: ({ disabled }: { disabled: boolean }) => <div data-testid="neko-viewer" aria-disabled={disabled} />
}));
const i18n = createInstance();
beforeAll(() => i18n.init({ lng: 'en', resources: { en: { translation: en } } }).then(() => undefined));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

const id = '11111111-1111-4111-8111-111111111111';
const runId = '22222222-2222-4222-8222-222222222222';
const captured = [{ type: 'tap', target: 'Show invoices' }];
const desktop = {
  provider: 'neko',
  sessionId: 'held-session',
  serverUrl: `/api/inspection-workflows/runs/${runId}/browser-workspaces/root/desktop/client`,
  width: 1280,
  height: 720
};
const message = en['inspection.execution.error.PAGE_LOAD_FAILED'];

function draft(
  revision: number,
  phase: 'idle' | 'recording' | 'interrupted' | 'review',
  captureSteps: typeof captured = [],
  { directState = 'started', errorCode = 'PAGE_LOAD_FAILED' } = {}
) {
  const recording = {
    runId,
    sourceCheckpointId: '33333333-3333-4333-8333-333333333333',
    sourceRevision: 1,
    scope: 'root',
    targetNodeId: '',
    steps: [],
    phase,
    captureSteps,
    ...(phase === 'interrupted' ? { errorCode } : {}),
    direct: { state: directState, targetUrl: 'https://example.test/', collectorIdentity: 'fixture' }
  };
  return {
    id,
    revision,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({ name: 'Invoices', nodeId: '', canvas: { nodes: [], edges: [] }, recording })
  };
}

function openRecording(document: ReturnType<typeof draft>, scopes: string[]) {
  vi.spyOn(http, 'apiMessageGet').mockImplementation(path => {
    if (path === `/api/inspection-workflows/recordings/${id}`) return Promise.resolve(document);
    if (path === `/api/inspection-workflows/recordings/${id}/scopes`) return Promise.resolve(scopes);
    return Promise.reject(new Error('Unexpected recording request'));
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <RouterProvider
          router={createMemoryRouter(
            [{ path: inspectionRoutePaths.recording, element: <InspectionRecordingWorkspacePage /> }],
            { initialEntries: [buildInspectionRecordingPath(id)] }
          )}
        />
      </I18nextProvider>
    </QueryClientProvider>
  );
}

function expectNoLogin() {
  expect(screen.queryByRole('heading', { name: en.inspection.browser.auth.title })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: en.inspection.browser.auth.submit })).not.toBeInTheDocument();
  expect(screen.queryByText(en.inspection.browser.recording.loginRequired)).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: i18n.t('inspection.node.signIn') })).not.toBeInTheDocument();
}

it.each([
  { timing: 'after', field: 'recordingError' },
  { timing: 'during', field: 'recordingError' },
  { timing: 'after', field: 'error' }
])('shows the $field and keeps the confirmed step on Stop $timing a busy frame', async ({ timing, field }) => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  let finishFrame!: () => void;
  const framePending = new Promise<void>(resolve => {
    finishFrame = resolve;
  });
  const deliverFrame = () => {
    finishFrame();
    return framePending;
  };
  const post = vi
    .spyOn(http, 'apiMessagePostWithErrorEnvelope')
    .mockRejectedValue(new Error('Unexpected recording command'))
    .mockResolvedValueOnce(draft(2, 'idle'))
    .mockResolvedValueOnce({ reply: { desktop }, draft: draft(3, 'idle') })
    .mockResolvedValueOnce({ reply: { desktop }, draft: draft(4, 'recording') })
    .mockResolvedValueOnce({ reply: { desktop, steps: captured }, draft: draft(5, 'recording', captured) })
    .mockImplementationOnce(async () => {
      await framePending;
      return {
        reply: { desktop, steps: [], recordingError: 'WORKSPACE_BUSY' },
        draft: draft(6, 'recording', captured)
      };
    })
    .mockResolvedValueOnce({
      reply: { [field]: 'PAGE_LOAD_FAILED', steps: [], ...(field === 'recordingError' ? { desktop } : {}) },
      draft: draft(7, 'interrupted', captured)
    });
  if (field === 'error')
    post.mockResolvedValueOnce(draft(8, 'interrupted', captured, { errorCode: 'WORKSPACE_RECORDING_INCOMPLETE' }));
  openRecording(draft(1, 'idle'), ['root']);
  fireEvent.click(await screen.findByRole('button', { name: 'Take control and record' }));
  const viewer = await screen.findByTestId('neko-viewer');
  const stop = await screen.findByRole('button', { name: 'Stop and review' });
  await waitFor(() => expect(stop).toBeEnabled());
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(await screen.findByRole('button', { name: /Show invoices/ })).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(post).toHaveBeenCalledTimes(5);
  if (timing === 'after') {
    await act(deliverFrame);
    expect(await screen.findByText(en.inspection.browser.auth.busy)).toBeVisible();
  }
  expect(viewer).toHaveAttribute('aria-disabled', 'false');
  expectNoLogin();
  fireEvent.click(stop);
  if (timing === 'during') {
    expect(post).toHaveBeenCalledTimes(5);
    await act(deliverFrame);
  }
  await waitFor(() => expect(post.mock.calls[5]?.[1]).toMatchObject({ action: 'stop' }));
  const browser = within(screen.getByRole('region', { name: 'Browser workspace' }));
  expect(await browser.findByText(message)).toBeVisible();
  expect(within(screen.getByRole('region', { name: 'Recorded steps' })).getByText(message)).toBeVisible();
  if (field === 'recordingError') {
    expect(browser.getByTestId('neko-viewer')).toBe(viewer);
    expect(viewer).toHaveAttribute('aria-disabled', 'false');
  } else expect(viewer).not.toBeInTheDocument();
  expectNoLogin();
  fireEvent.click(screen.getByRole('button', { name: 'Review confirmed steps' }));
  expect(await screen.findByDisplayValue('Show invoices')).toBeEnabled();
  const commands = post.mock.calls.filter(([path]) => path.endsWith('/commands'));
  expect(commands.map(([, input]) => (input as { action: string }).action)).toEqual([
    'take',
    'record',
    'frame',
    'frame',
    'stop'
  ]);
});

it.each(['started', 'interrupted'])(
  'opens an interrupted stored capture with a %s browser and reviews its steps',
  async directState => {
    const saved = (revision: number, errorCode = 'PAGE_LOAD_FAILED') =>
      draft(revision, 'interrupted', captured, { directState, errorCode });
    const post = vi
      .spyOn(http, 'apiMessagePostWithErrorEnvelope')
      .mockRejectedValue(new Error('Unexpected recording revision'))
      .mockResolvedValueOnce(saved(8))
      .mockResolvedValueOnce(saved(9, 'WORKSPACE_RECORDING_INCOMPLETE'));
    openRecording(saved(7), directState === 'started' ? ['root'] : []);
    const steps = within(await screen.findByRole('region', { name: 'Recorded steps' }));
    expect(steps.getByText(message)).toBeVisible();
    if (directState === 'interrupted') {
      const browser = within(screen.getByRole('region', { name: 'Browser workspace' }));
      expect(browser.getByText(message)).toBeVisible();
    }
    expectNoLogin();
    expect(screen.queryByTestId('neko-viewer')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review confirmed steps' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Use this tab' }));
    await screen.findByRole('button', { name: 'Start recording' });
    fireEvent.click(screen.getByRole('button', { name: 'Review confirmed steps' }));
    expect(await screen.findByDisplayValue('Show invoices')).toBeEnabled();
    expect(post.mock.calls.map(([path]) => path.split('/').pop())).toEqual(['claim', 'interrupt']);
  }
);

it('claims a closed recording, saves a request assertion at the sole check and restores it read-only', async () => {
  const saved = draft(5, 'review', [], { directState: 'closed' });
  const content = JSON.parse(saved.editorJson);
  content.recording.steps = captured;
  content.canvas.nodes = [
    { id: 'receipt', type: 'naturalCheck', data: { assertionMode: 'assertText', assertText: '' } }
  ];
  saved.editorJson = JSON.stringify(content);
  const assertion = { type: 'assertRequest', target: '/invoices', value: '201' };
  const writes = vi.spyOn(http, 'apiMessagePostWithErrorEnvelope').mockImplementation((path, body) => {
    const resource = `/api/inspection-workflows/recordings/${id}`;
    if (path === resource + '/assertion') {
      expect(body).toEqual({ clientId: expect.any(String), expectedRevision: 6, targetNodeId: 'receipt', assertion });
      Object.assign(content.recording, { targetNodeId: 'receipt', reviewAssertion: assertion });
      saved.editorJson = JSON.stringify(content);
    } else if (path !== resource + '/claim') throw new Error('Unexpected write ' + path);
    saved.revision++;
    return Promise.resolve({ ...saved });
  });
  openRecording(saved, []);
  const button = (name: string) => screen.getByRole('button', { name });
  const labels = en.inspection.reviewAssertion;
  await screen.findByRole('button', { name: labels.add });
  expect(button(labels.add)).toBeDisabled();
  fireEvent.click(button(en.inspection.recorder.claim));
  await waitFor(() => expect(button(labels.add)).toBeEnabled());
  fireEvent.click(button(labels.add));
  const dialog = within(await screen.findByRole('dialog'));
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  fireEvent.mouseDown(dialog.getByRole('combobox', { name: en.inspection.assertionMode.label }));
  fireEvent.click(
    screen.getByText(en.inspection.assertionMode.assertRequest, { selector: '.ant-select-item-option-content' })
  );
  const path = dialog.getByRole('textbox', { name: en.inspection.assertionTarget.assertRequest });
  const status = dialog.getByRole('textbox', { name: en.inspection.assertionTarget.httpStatus });
  fireEvent.change(path, { target: { value: 'https://other.example/invoices' } });
  expect(button(labels.save)).toBeDisabled();
  fireEvent.change(path, { target: { value: assertion.target } });
  fireEvent.change(status, { target: { value: '20' } });
  expect(button(labels.save)).toBeDisabled();
  fireEvent.change(status, { target: { value: '201' } });
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  fireEvent.click(button(labels.save));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  expect(writes.mock.calls.map(([path]) => path.split('/').at(-1))).toEqual(['claim', 'assertion']);
  expect(writes.mock.calls[0]![1]).toMatchObject({
    expectedRevision: 5,
    clientId: (writes.mock.calls[1]![1] as { clientId: string }).clientId
  });
  cleanup();
  openRecording(saved, []);
  expect(await screen.findByText(assertion.target)).toBeVisible();
  expect(button(labels.edit)).toBeDisabled();
  expect(writes).toHaveBeenCalledTimes(2);
});

it.each([false, true])('preserves the recording load error and its return action (embedded: %s)', embedded => {
  const back = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <InspectionRecordingPanel recordingId="new" {...(embedded ? { back } : {})} />
      </I18nextProvider>
    </QueryClientProvider>
  );
  const failure = within(screen.getByRole('alert', { name: en.inspection.recorder.loadFailed }));
  if (embedded) {
    fireEvent.click(failure.getByRole('button', { name: en.common.back }));
    expect(back).toHaveBeenCalledOnce();
  } else expect(failure.getByRole('link', { name: en.common.back })).toHaveAttribute('href', inspectionRoutePaths.list);
});
