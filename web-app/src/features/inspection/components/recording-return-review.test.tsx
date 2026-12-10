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
import { ConfigProvider } from 'antd';
import { buildInspectionRecordingPath } from '@/shared/navigation/app-paths';
import type { RecordingDraft } from '../model/recording-workspace';
import { RecordingReturnReview } from './recording-return-review';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(cleanup);
const candidate: RecordingDraft = {
  id: '11111111-1111-4111-8111-111111111111',
  revision: 2,
  workflowId: null,
  baseDraftVersion: 0,
  updatedAt: 1,
  content: {
    name: 'Fixture',
    nodeId: '',
    canvas: { nodes: [{ id: 'open', type: 'openPage', data: { targetUrl: 'https://example.org' } }], edges: [] },
    recording: {
      sourceCheckpointId: 'source',
      sourceRevision: 1,
      runId: 'run',
      scope: 'root',
      phase: 'returned',
      returnId: '22222222-2222-4222-8222-222222222222',
      steps: [
        {
          type: 'tap',
          target: 'Continue',
          locator: { kind: 'id', name: 'Continue' },
          sourceOrigin: 'https://example.org'
        }
      ],
      captureSteps: [],
      targetNodeId: 'check'
    }
  }
};
it('links a blocked return review directly to its fenced recording workspace', async () => {
  const onReopen = vi.fn();
  render(
    <RecordingReturnReview
      onReopen={onReopen}
      state={{ candidate, pending: false, url: '', error: '', open: vi.fn(), adopt: vi.fn(), import: vi.fn() }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reviewReturn' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(document.querySelector('[data-recording-tip]')).toBeNull();
  expect(dialog.getByRole('button', { name: 'inspection.browser.recording.insert' })).toBeDisabled();
  fireEvent.click(dialog.getByRole('button', { name: 'inspection.recorder.reopenTab' }));
  expect(onReopen).toHaveBeenCalledExactlyOnceWith(buildInspectionRecordingPath(candidate.id));
});

it('offers the original checkpoint in this tab when the returned recording conflicts with the current editor', async () => {
  const state = {
    candidate,
    pending: false,
    url: '',
    error: 'inspection.authoring.conflict',
    open: vi.fn(),
    adopt: vi.fn(),
    import: vi.fn()
  };
  render(<RecordingReturnReview onReopen={vi.fn()} state={state} />);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reviewReturn' }));
  const dialog = within(await screen.findByRole('dialog'));
  const link = dialog.getByRole('link', { name: 'inspection.recorder.openCanvas' });
  expect(link).toHaveAttribute('href', `/inspections/new?checkpoint=source&recording=${candidate.id}`);
  expect(link).not.toHaveAttribute('target');
  expect(state.import).not.toHaveBeenCalled();
});

function showCandidate(draft: RecordingDraft) {
  const state = {
    candidate: draft,
    pending: false,
    url: buildInspectionRecordingPath(draft.id),
    error: '',
    open: vi.fn(),
    adopt: vi.fn(),
    import: vi.fn()
  };
  const onReopen = vi.fn();
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <RecordingReturnReview state={state} onReopen={onReopen} />
    </ConfigProvider>
  );
  return { state, onReopen };
}

it('reviews the saved session and only its post-login actions before explicit import', async () => {
  const draft = structuredClone(candidate);
  draft.content.recording.steps = [
    { type: 'tap', target: 'Before sign-in' },
    { type: 'tap', target: 'Open orders' }
  ];
  draft.content.recording.authentication = {
    afterStep: 1,
    state: 'complete',
    sessionId: 'private-session-ref',
    sessionName: 'Orders QA',
    readyText: 'Welcome back'
  };
  const { state } = showCandidate(draft);
  expect(document.querySelector('[data-recording-tip]')).toHaveAttribute('data-recording-tip', 'review');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reviewReturn' }));
  const modal = await screen.findByRole('dialog');
  expect(document.querySelectorAll('[data-recording-tip]')).toHaveLength(1);
  expect(modal.querySelector('[data-recording-tip]')).toHaveAttribute('data-recording-tip', 'import');
  const review = within(modal);
  expect(review.getByRole('button', { name: 'inspection.browser.recording.insert' }).parentElement).toContainElement(
    modal.querySelector('[data-recording-tip]')
  );
  await waitFor(() => expect(review.getByText('inspection.recorder.authentication.saved')).toBeVisible());
  expect(modal).toHaveTextContent('Orders QA');
  expect(modal).toHaveTextContent('Welcome back');
  expect(review.getByText('inspection.recorder.authentication.businessActions')).toBeVisible();
  expect(review.getAllByRole('listitem')).toHaveLength(1);
  expect(review.getByText(/Open orders/)).toBeVisible();
  expect(modal.innerHTML).not.toContain('Before sign-in');
  expect(modal.innerHTML).not.toContain('private-session-ref');
  expect(state.import).not.toHaveBeenCalled();
  fireEvent.click(review.getByRole('button', { name: 'inspection.browser.recording.insert' }));
  expect(state.import).toHaveBeenCalledOnce();
});

it('keeps incomplete sign-in out of the preview and returns to the recording to resolve it', async () => {
  const draft = structuredClone(candidate);
  draft.content.recording.steps = [{ type: 'tap', target: 'Before sign-in' }];
  draft.content.recording.authentication = { afterStep: 1, state: 'pending' };
  const { state, onReopen } = showCandidate(draft);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reviewReturn' }));
  const modal = await screen.findByRole('dialog');
  const review = within(modal);
  expect(review.getByRole('button', { name: 'inspection.browser.recording.insert' })).toBeDisabled();
  await waitFor(() => expect(review.getByText('inspection.recorder.authentication.required')).toBeVisible());
  expect(modal.innerHTML).not.toContain('Before sign-in');
  fireEvent.click(review.getByRole('button', { name: 'inspection.recorder.reopenTab' }));
  expect(onReopen).toHaveBeenCalledExactlyOnceWith(buildInspectionRecordingPath(draft.id));
  expect(state.import).not.toHaveBeenCalled();
});

it('offers recorder re-entry while the recording has no import receipt', () => {
  const draft = structuredClone(candidate);
  delete draft.content.recording.returnId;
  const { state, onReopen } = showCandidate(draft);
  expect(screen.queryByRole('button', { name: 'inspection.recorder.reviewReturn' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reopenTab' }));
  expect(onReopen).toHaveBeenCalledExactlyOnceWith(buildInspectionRecordingPath(draft.id));
  expect(state.import).not.toHaveBeenCalled();
});

it('keeps the replay restriction on an action before a linked login even though import excludes that action', async () => {
  const draft = structuredClone(candidate);
  draft.content.recording.authentication = {
    afterStep: 1,
    state: 'configured',
    readyText: 'Dashboard',
    credentialRef: 'cred:' + draft.id + '@1',
    loginMode: 'ai'
  };
  const { state } = showCandidate(draft);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.reviewReturn' }));
  const modal = await screen.findByRole('dialog');
  const review = within(modal);
  await waitFor(() => expect(review.getByText('credentials.login.ai')).toBeVisible());
  expect(review.getByText('inspection.recorder.draftOnly')).toBeVisible();
  expect(modal.innerHTML).not.toContain('Continue');
  expect(review.getByRole('button', { name: 'inspection.browser.recording.insert' })).toBeDisabled();
  expect(state.import).not.toHaveBeenCalled();
});
