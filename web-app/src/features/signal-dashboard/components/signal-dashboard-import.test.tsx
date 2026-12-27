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

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import fixture from '@/platform/perses/model/fixtures/supported-dashboard.json';
import { SignalDashboardImport } from './signal-dashboard-import';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
it('does not replace the newest selected import file when an older file read resolves later', async () => {
  const firstDoc = structuredClone(fixture);
  firstDoc.metadata.name = 'first-dashboard';
  const secondDoc = structuredClone(fixture);
  secondDoc.metadata.name = 'second-dashboard';
  let finishOld!: (value: string) => void;
  const first = new File([JSON.stringify(firstDoc)], 'first.json', { type: 'application/json' });
  const second = new File([JSON.stringify(secondDoc)], 'second.json', { type: 'application/json' });
  Object.defineProperty(first, 'text', {
    value: () =>
      new Promise<string>(resolve => {
        finishOld = resolve;
      })
  });
  Object.defineProperty(second, 'text', { value: () => Promise.resolve(JSON.stringify(secondDoc)) });
  render(<SignalDashboardImport open close={vi.fn()} submit={() => true} />);
  const input = screen.getByLabelText('signalDashboard.importFile');
  fireEvent.change(input, { target: { files: [first] } });
  fireEvent.change(input, { target: { files: [second] } });
  const selectedName = () =>
    (
      JSON.parse(screen.getByLabelText<HTMLTextAreaElement>('signalDashboard.documentJson').value || '{}') as {
        metadata?: { name?: string };
      }
    ).metadata?.name;
  await waitFor(() => expect(selectedName()).toBe('second-dashboard'));
  await act(async () => {
    finishOld(JSON.stringify(firstDoc));
    await Promise.resolve();
  });
  expect(selectedName()).toBe('second-dashboard');
});

it.each(['manual', 'close'])('retires an older file read after %s interaction', async interaction => {
  let finish!: (value: string) => void;
  const file = new File(['{}'], 'slow.json');
  Object.defineProperty(file, 'text', {
    value: () =>
      new Promise<string>(resolve => {
        finish = resolve;
      })
  });
  const { rerender } = render(<SignalDashboardImport open close={vi.fn()} submit={() => true} />);
  fireEvent.change(screen.getByLabelText('signalDashboard.importFile'), { target: { files: [file] } });
  if (interaction === 'manual')
    fireEvent.change(screen.getByLabelText('signalDashboard.documentJson'), { target: { value: 'Manual input' } });
  else rerender(<SignalDashboardImport open={false} close={vi.fn()} submit={() => true} />);
  await act(async () => {
    finish('Stale file');
    await Promise.resolve();
  });
  if (interaction === 'close') rerender(<SignalDashboardImport open close={vi.fn()} submit={() => true} />);
  expect(screen.getByLabelText('signalDashboard.documentJson')).toHaveValue(
    interaction === 'manual' ? 'Manual input' : ''
  );
});
it.each([
  ['{', 'syntax'],
  ['[]', 'structure'],
  [JSON.stringify({ ...fixture, metadata: { ...fixture.metadata, project: 'other' } }), 'field']
])('blocks invalid content before submission (%s)', (text, code) => {
  const submit = vi.fn(() => true);
  render(<SignalDashboardImport open close={vi.fn()} submit={submit} />);
  fireEvent.change(screen.getByLabelText('signalDashboard.documentJson'), { target: { value: text } });
  expect(screen.getByLabelText('signalDashboard.documentJson')).toHaveValue(text);
  expect(screen.getByRole('alert')).toHaveTextContent('signalDashboard.importValidation.' + code);
  expect(screen.getByRole('button', { name: 'signalDashboard.importOpenDraft' })).toBeDisabled();
  expect(submit).not.toHaveBeenCalled();
});

it('submits valid content only on opening the draft and retains it on rejection', () => {
  const submit = vi.fn(() => false);
  const text = JSON.stringify(fixture);
  render(<SignalDashboardImport open close={vi.fn()} submit={submit} />);
  fireEvent.change(screen.getByLabelText('signalDashboard.documentJson'), { target: { value: text } });
  const action = screen.getByRole('button', { name: 'signalDashboard.importOpenDraft' });
  expect(action).toBeEnabled();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(action);
  expect(submit).toHaveBeenCalledWith(text, false);
  expect(screen.getByLabelText('signalDashboard.documentJson')).toHaveValue(text);
  expect(screen.getByRole('alert')).toHaveTextContent('signalDashboard.importValidation.submit');
});
