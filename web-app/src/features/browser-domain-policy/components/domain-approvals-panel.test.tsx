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
import { DomainApprovalsPanel } from './domain-approvals-panel';
import type { DomainApprovalsView } from '../model/domain-policy';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
function state(): DomainApprovalsView {
  return {
    kind: 'ready',
    capability: 'VERIFIED',
    pending: [
      {
        requestId: 'request',
        origin: 'https://identity.example:443',
        targetId: 'browser-1',
        kind: 'DOCUMENT' as const,
        navigation: 'POPUP' as const,
        resourceType: null,
        addresses: ['8.8.8.8'],
        port: 443,
        addressSetFingerprint: 'a'.repeat(64),
        executorZone: 'main-default-collector',
        eligibility: 'APPROVABLE' as const,
        canPersist: false,
        expiresAt: 1900000000000
      }
    ],
    busyRequestId: undefined,
    retryNavigation: false,
    error: undefined,
    decide: vi.fn(),
    refresh: vi.fn()
  };
}
it('shows only the canonical origin and makes an explicit session decision', () => {
  const value = state();
  render(<DomainApprovalsPanel state={value} />);
  expect(screen.getByText('https://identity.example:443')).toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'browserDomain.approvals.allow' }));
  expect(value.decide).toHaveBeenCalledExactlyOnceWith('request', 'SESSION_ALLOW');
});
it.each(['UNVERIFIED', 'HARD_DENY'] as const)('provides no approval buttons for %s', capability => {
  render(<DomainApprovalsPanel state={{ ...state(), capability, kind: 'unsupported' }} />);
  expect(screen.queryByRole('button', { name: 'browserDomain.approvals.allow' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'browserDomain.approvals.deny' })).not.toBeInTheDocument();
});
it('disables repeated decisions while the previous explicit command is pending', () => {
  render(<DomainApprovalsPanel state={{ ...state(), busyRequestId: 'request' }} />);
  expect(screen.getByRole('button', { name: 'browserDomain.approvals.allow' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'browserDomain.approvals.deny' })).toBeDisabled();
});
it('does not report an ALLOW when the server returns a policy denial and removes the prompt', () => {
  render(
    <DomainApprovalsPanel
      state={{
        ...state(),
        kind: 'waiting',
        pending: [],
        error: {
          kind: 'blocked',
          code: 'BROWSER_DOMAIN_PERMANENT_DENY'
        }
      }}
    />
  );
  expect(screen.getByText('browserDomain.errors.blocked')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'browserDomain.approvals.allow' })).not.toBeInTheDocument();
});
it('shows session closure ahead of stale network-deny metadata', () => {
  render(<DomainApprovalsPanel state={{ ...state(), kind: 'closed', capability: 'HARD_DENY', pending: [] }} />);
  expect(screen.getByText('browserDomain.approvals.closed')).toBeInTheDocument();
  expect(screen.queryByText('browserDomain.approvals.networkDenied')).not.toBeInTheDocument();
});

it('offers only a read refresh after an intent expired without declaring session closure', () => {
  const value = {
    ...state(),
    kind: 'waiting' as const,
    pending: [],
    error: { kind: 'expired' as const, code: 'BROWSER_DOMAIN_INTENT_STALE' }
  };
  render(<DomainApprovalsPanel state={value} />);
  expect(screen.getByText('browserDomain.errors.expired')).toBeInTheDocument();
  expect(screen.queryByText('browserDomain.approvals.closed')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'browserDomain.approvals.allow' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'common.refresh' }));
  expect(value.refresh).toHaveBeenCalledTimes(1);
  expect(value.decide).not.toHaveBeenCalled();
});

it('stays quiet between approval requests and announces a required navigation retry', () => {
  const pending = state();
  const waiting = { ...pending, kind: 'waiting' as const, pending: [] };
  const { rerender } = render(<DomainApprovalsPanel state={waiting} />);
  expect(screen.queryByText('browserDomain.approvals.waiting')).not.toBeInTheDocument();
  rerender(<DomainApprovalsPanel state={pending} />);
  expect(screen.getByRole('button', { name: 'browserDomain.approvals.allow' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'browserDomain.approvals.deny' })).toBeEnabled();
  rerender(<DomainApprovalsPanel state={{ ...waiting, retryNavigation: true }} />);
  expect(screen.getByRole('status')).toHaveTextContent('browserDomain.approvals.retryNavigation');
  expect(screen.queryByText('browserDomain.approvals.waiting')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'browserDomain.approvals.allow' })).not.toBeInTheDocument();
});
