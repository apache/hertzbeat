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
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${Object.values(values).join(' ')}` : key)
  })
}));
afterEach(cleanup);
function state(canPersist = true): DomainApprovalsView {
  return {
    kind: 'ready',
    capability: 'VERIFIED',
    pending: [
      {
        requestId: 'request',
        targetId: 'browser-1',
        origin: 'https://identity.example:443',
        kind: 'PRIVATE_RESOURCE',
        navigation: null,
        resourceType: 'fetch',
        addresses: ['10.12.0.7'],
        port: 443,
        addressSetFingerprint: 'a'.repeat(64),
        executorZone: 'main-default-collector',
        eligibility: 'APPROVABLE',
        expiresAt: 1900000000000,
        canPersist
      }
    ],
    busyRequestId: undefined,
    retryNavigation: false,
    error: undefined,
    decide: vi.fn(),
    refresh: vi.fn()
  };
}
it('shows safe origin/IP/port/zone/class evidence and exactly four explicit choices', () => {
  const value = state();
  render(<DomainApprovalsPanel state={value} />);
  expect(screen.getByText('10.12.0.7')).toBeInTheDocument();
  expect(screen.getByText(/main-default-collector/)).toBeInTheDocument();
  expect(screen.getByText(/browserDomain.evidence.port 443/)).toBeInTheDocument();
  for (const [key, choice] of [
    ['allow', 'SESSION_ALLOW'],
    ['alwaysAllow', 'ALWAYS_ALLOW'],
    ['deny', 'DENY_RUN'],
    ['denyAlways', 'DENY_ALWAYS']
  ]) {
    fireEvent.click(screen.getByRole('button', { name: `browserDomain.approvals.${key}` }));
    expect(value.decide).toHaveBeenLastCalledWith('request', choice);
  }
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});
it('does not offer persistent choices for an unsaved Flow', () => {
  render(<DomainApprovalsPanel state={state(false)} />);
  expect(screen.queryByRole('button', { name: 'browserDomain.approvals.alwaysAllow' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'browserDomain.approvals.denyAlways' })).not.toBeInTheDocument();
});
it.each(['HARD_DENY', 'UNRESOLVED'] as const)(
  'shows %s honestly, blocks allows, and permits explicit denies',
  eligibility => {
    const value = state();
    value.pending = value.pending.map(item => ({ ...item, eligibility }));
    render(<DomainApprovalsPanel state={value} />);
    expect(screen.getByText(`browserDomain.evidence.${eligibility}`)).toBeInTheDocument();
    for (const key of ['allow', 'alwaysAllow']) {
      const button = screen.getByRole('button', { name: `browserDomain.approvals.${key}` });
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(value.decide).not.toHaveBeenCalled();
    for (const [key, choice] of [
      ['deny', 'DENY_RUN'],
      ['denyAlways', 'DENY_ALWAYS']
    ]) {
      const button = screen.getByRole('button', { name: `browserDomain.approvals.${key}` });
      expect(button).toBeEnabled();
      fireEvent.click(button);
      expect(value.decide).toHaveBeenLastCalledWith('request', choice);
    }
  }
);
