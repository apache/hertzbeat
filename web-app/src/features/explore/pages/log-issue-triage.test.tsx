/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { LogIssueTriage } from './log-issue-triage';

const edit = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false, isError: false }));
vi.mock('../controller/use-log-error-issues', () => ({
  useLogIssueLifecycle: () => ({
    read: { data: { editable: true, timeline: { revision: 0, status: 'open', owner: null, changes: [] } } },
    edit,
    conflict: false
  })
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  cleanup();
  edit.isPending = false;
  edit.mutate.mockClear();
});

it('keeps the keyboard target during triage and ignores repeat submissions until the write completes', async () => {
  const request = { actor: { workspaceId: 'test', username: 'reviewer' }, scope: '/logs', revision: 0 };
  const page = () => <LogIssueTriage id="issue" request={request} zone="UTC" />;
  const view = render(page());
  const claim = screen.getByRole('button', { name: 'explore.logIssues.lifecycle.claim' });
  const status = screen.getByRole('combobox');
  claim.focus();
  fireEvent.click(claim);
  expect(edit.mutate).toHaveBeenCalledTimes(1);
  edit.isPending = true;
  view.rerender(page());
  expect(claim).toHaveAttribute('aria-disabled', 'true');
  expect(claim).toHaveFocus();
  fireEvent.click(claim);
  fireEvent.mouseDown(status);
  fireEvent.click(await screen.findByText('explore.logIssues.lifecycle.reviewed'));
  expect(edit.mutate).toHaveBeenCalledTimes(1);
  expect(screen.getAllByText('explore.logIssues.lifecycle.open').length).toBeGreaterThan(0);
  edit.isPending = false;
  view.rerender(page());
  status.focus();
  fireEvent.mouseDown(status);
  fireEvent.click(await screen.findByText('explore.logIssues.lifecycle.reviewed'));
  expect(edit.mutate).toHaveBeenCalledTimes(2);
  edit.isPending = true;
  view.rerender(page());
  expect(status).toHaveAttribute('aria-disabled', 'true');
  expect(status).toHaveFocus();
});
