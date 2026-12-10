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
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BrowserWorkspaceView } from '../model/browser-workspace';
import { RecordingCaptureBoundary } from './recording-capture-boundary';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
const state = (): BrowserWorkspaceView => ({
  scopes: ['scope'],
  scope: 'scope',
  select: vi.fn(),
  held: true,
  busy: false,
  continuity: 0,
  error: '',
  perform: vi.fn().mockResolvedValue(undefined),
  recordingBoundary: { state: 'pending', origin: 'https://example.net', documentId: 'doc-1', afterStep: 2 }
});
it('requires an explicit click and binds approval to the observed document', () => {
  const value = state();
  const view = render(<RecordingCaptureBoundary state={value} />);
  expect(value.perform).not.toHaveBeenCalled();
  expect(screen.getByText('inspection.recorder.capture.privacy')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.capture.allow' }));
  expect(value.perform).toHaveBeenCalledWith('captureOrigin', undefined, undefined, {
    origin: 'https://example.net',
    documentId: 'doc-1'
  });
  view.rerender(<RecordingCaptureBoundary state={{ ...value, busy: true }} />);
  expect(screen.getByRole('button')).toBeDisabled();
});
it('never offers capture over a login or lost-control state', () => {
  const value = state();
  const view = render(
    <RecordingCaptureBoundary state={{ ...value, authentication: { state: 'pending', fields: [] } }} />
  );
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  view.rerender(<RecordingCaptureBoundary state={{ ...value, held: false }} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
it('does not repeat approval for an active boundary', () => {
  const value = state();
  render(
    <RecordingCaptureBoundary
      state={{ ...value, recordingBoundary: { ...value.recordingBoundary!, state: 'active' } }}
    />
  );
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.getByText('inspection.recorder.capture.active')).toBeVisible();
});
