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
import { WorkflowAuthorizationDialog } from './workflow-authorization-dialog';
import type { WorkflowAuthorizationView } from '../model/workflow-authorization';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
function state(): WorkflowAuthorizationView {
  return {
    kind: 'future',
    loading: false,
    busy: false,
    error: undefined,
    expired: false,
    locked: false,
    canSubmit: false,
    choices: {},
    start: undefined,
    future: {
      reviewId: 'review',
      draftVersion: 2,
      snapshotHash: 'a'.repeat(64),
      policyRevision: '1',
      expiresAt: 1900000000000,
      entries: [
        {
          requestId: 'entry',
          targetId: 'browser-1',
          origin: 'https://identity.example:443',
          kind: 'DOCUMENT',
          navigation: 'TOP',
          resourceType: null,
          addresses: ['8.8.8.8'],
          port: 443,
          addressSetFingerprint: 'b'.repeat(64),
          executorZone: 'main-default-collector',
          eligibility: 'APPROVABLE',
          canPersist: true,
          expiresAt: 1900000000000,
          authorization: 'REVIEW_REQUIRED'
        }
      ]
    },
    cancel: vi.fn(),
    refresh: vi.fn(),
    submit: vi.fn(),
    select: vi.fn(),
    revoke: vi.fn()
  };
}
it('requires explicit future choices and offers Keep draft without session promotion', () => {
  const value = state();
  render(<WorkflowAuthorizationDialog state={value} />);
  expect(screen.getByRole('button', { name: 'inspection.authorization.saveChoices' })).toBeDisabled();
  expect(screen.queryByText('browserDomain.approvals.allow')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'browserDomain.approvals.alwaysAllow' }));
  expect(value.select).toHaveBeenCalledWith('entry', 'ALWAYS_ALLOW');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.authorization.keepDraft' }));
  expect(value.cancel).toHaveBeenCalledOnce();
  expect(value.submit).not.toHaveBeenCalled();
});
it('shows exactly the server-extracted multi-root start summary and separate start confirmation', () => {
  const value: WorkflowAuthorizationView = {
    ...state(),
    kind: 'start',
    future: undefined,
    canSubmit: true,
    start: {
      reviewId: 'review',
      snapshotHash: 'a'.repeat(64),
      expiresAt: 1900000000000,
      roots: [
        { targetId: 'one', origin: 'https://first.example:443', executorZone: 'main-default-collector' },
        { targetId: 'two', origin: 'https://second.example:443', executorZone: 'main-default-collector' }
      ]
    }
  };
  render(<WorkflowAuthorizationDialog state={value} />);
  expect(screen.getByText('https://first.example:443')).toBeInTheDocument();
  expect(screen.getByText('https://second.example:443')).toBeInTheDocument();
  expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.authorization.startRun' }));
  expect(value.submit).toHaveBeenCalledOnce();
});
it('offers a read refresh after review expiry and keeps the write disabled', () => {
  const value = { ...state(), expired: true };
  render(<WorkflowAuthorizationDialog state={value} />);
  expect(screen.getByRole('button', { name: 'inspection.authorization.saveChoices' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'common.refresh' }));
  expect(value.refresh).toHaveBeenCalledOnce();
  expect(value.submit).not.toHaveBeenCalled();
});

it.each(['APPROVED', 'DENIED'] as const)(
  'offers explicit revocation of an existing %s future decision',
  authorization => {
    const value = state();
    value.future!.entries[0]!.authorization = authorization;
    render(<WorkflowAuthorizationDialog state={value} />);
    fireEvent.click(screen.getByRole('button', { name: 'inspection.authorization.revokeDecision' }));
    expect(value.revoke).toHaveBeenCalledWith('entry');
    expect(value.submit).not.toHaveBeenCalled();
    expect(value.cancel).not.toHaveBeenCalled();
  }
);

it.each(['busy', 'loading', 'locked', 'expired'] as const)('fences revocation while the review is %s', flag => {
  const value = { ...state(), [flag]: true };
  value.future!.entries[0]!.authorization = 'APPROVED';
  render(<WorkflowAuthorizationDialog state={value} />);
  if (flag === 'loading')
    expect(screen.queryByRole('button', { name: 'inspection.authorization.revokeDecision' })).not.toBeInTheDocument();
  else expect(screen.getByRole('button', { name: 'inspection.authorization.revokeDecision' })).toBeDisabled();
  expect(value.revoke).not.toHaveBeenCalled();
});

it.each(['unpersistable', 'public', 'unreviewed'] as const)('keeps an %s entry outside the revoke action', kind => {
  const value = state();
  const entry = value.future!.entries[0]!;
  entry.authorization = 'APPROVED';
  if (kind === 'unpersistable') entry.canPersist = false;
  if (kind === 'public') entry.kind = 'PUBLIC_RESOURCE';
  if (kind === 'unreviewed') entry.authorization = 'REVIEW_REQUIRED';
  render(<WorkflowAuthorizationDialog state={value} />);
  expect(screen.queryByRole('button', { name: 'inspection.authorization.revokeDecision' })).not.toBeInTheDocument();
});
