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
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import type { UiSession } from '@/core/auth/session-contract';
import { DomainPolicyError } from '../api/domain-policy-api';
import { useDomainApprovals } from './use-domain-approvals';
import { useDomainRules } from './use-domain-rules';

const api = vi.hoisted(() => ({ pending: vi.fn(), decide: vi.fn(), rules: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock('../api/domain-policy-api', async original => ({
  ...(await original<typeof import('../api/domain-policy-api')>()),
  loadDomainApprovals: api.pending,
  decideDomainApproval: api.decide,
  loadDomainRules: api.rules,
  saveDomainRule: api.save,
  deleteDomainRule: api.remove
}));
const workbenchSession: UiSession = {
  authenticated: true,
  username: 'alice',
  workspaceId: 'workspace-a',
  roles: ['ADMIN'],
  expiresAt: null
};
const binding = {
  recordingId: '11111111-1111-4111-8111-111111111111',
  clientId: '22222222-2222-4222-8222-222222222222',
  sessionKey: 'run-a'
};
const requestId = '33333333-3333-4333-8333-333333333333';
const origin = 'https://identity.example:443';
function ready() {
  return {
    status: 'READY',
    capability: 'VERIFIED',
    code: 'BROWSER_DOMAIN_APPROVAL_REQUIRED',
    policyRevision: '1',
    expiresAt: Date.now() + 60000,
    pending: [
      {
        requestId,
        origin,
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
        expiresAt: Date.now() + 30000
      }
    ]
  };
}
function harness(initial = workbenchSession) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  let replace!: (value: UiSession) => void;
  function Wrapper({ children }: PropsWithChildren) {
    const [session, setSession] = useState(initial);
    replace = setSession;
    return (
      <QueryClientProvider client={client}>
        <SessionContext.Provider value={{ session, loading: false, retry: () => undefined }}>
          {children}
        </SessionContext.Provider>
      </QueryClientProvider>
    );
  }
  return { wrapper: Wrapper, client, replace: (value: UiSession) => replace(value) };
}
beforeEach(() => {
  api.pending.mockResolvedValue(ready());
  api.rules.mockResolvedValue({ revision: 1, origins: { [origin]: 'ALLOW' } });
  api.decide.mockResolvedValue({
    outcome: 'ALLOW',
    code: 'BROWSER_DOMAIN_SESSION_ALLOW',
    policyRevision: '2',
    authorizationState: 'APPLIED'
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('never submits either decision for unsupported evidence', async () => {
  api.pending.mockResolvedValue({ ...ready(), status: 'UNSUPPORTED', capability: 'UNVERIFIED', pending: [] });
  const h = harness();
  const { result } = renderHook(() => useDomainApprovals(binding, true), h);
  await waitFor(() => expect(result.current.kind).toBe('unsupported'));
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  await act(() => result.current.decide(requestId, 'DENY_RUN'));
  expect(api.decide).not.toHaveBeenCalled();
});

it('does not submit an expired prompt or extend the root deadline', async () => {
  const value = ready();
  api.pending.mockResolvedValue({
    ...value,
    expiresAt: Date.now() - 1,
    pending: value.pending.map(item => ({ ...item, expiresAt: Date.now() - 2 }))
  });
  const h = harness();
  const { result } = renderHook(() => useDomainApprovals(binding, true), h);
  await waitFor(() => expect(result.current.kind).toBe('closed'));
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  expect(api.decide).not.toHaveBeenCalled();
  expect(result.current.pending).toEqual([]);
});

it('uses the same workbench admission for session decisions and permanent rules', async () => {
  const h = harness();
  const approvals = renderHook(() => useDomainApprovals(binding, true), h);
  const rules = renderHook(useDomainRules, h);
  await waitFor(() => expect(approvals.result.current.kind).toBe('ready'));
  await waitFor(() => expect(rules.result.current.kind).toBe('ready'));
  await act(() => approvals.result.current.decide(requestId, 'SESSION_ALLOW'));
  act(() => rules.result.current.open({ origin, decision: 'ALLOW' }));
  api.save.mockResolvedValueOnce({ revision: 2, origins: { [origin]: 'DENY' } });
  await act(() => rules.result.current.save({ origin, decision: 'DENY' }));
  expect(api.decide).toHaveBeenCalledOnce();
  expect(api.save).toHaveBeenCalledOnce();
});

it.each(['USER', 'GUEST'])('does not invent a second workbench admission for legacy %s metadata', role => {
  const h = harness({ ...workbenchSession, roles: [role] });
  const approvals = renderHook(() => useDomainApprovals(binding, true), h);
  const rules = renderHook(useDomainRules, h);
  expect(approvals.result.current.kind).toBe('permission');
  expect(rules.result.current.kind).toBe('permission');
  expect(api.pending).not.toHaveBeenCalled();
  expect(api.rules).not.toHaveBeenCalled();
});
it('clears current evidence on binding changes and fences an old approval callback', async () => {
  const h = harness();
  const { result, rerender } = renderHook(({ value }) => useDomainApprovals(value, true), {
    ...h,
    initialProps: { value: binding }
  });
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  const staleDecide = result.current.decide;
  api.pending.mockImplementation(() => new Promise(() => undefined));
  rerender({ value: { ...binding, sessionKey: 'run-b' } });
  expect(result.current.pending).toEqual([]);
  await act(() => staleDecide(requestId, 'SESSION_ALLOW'));
  expect(api.decide).not.toHaveBeenCalled();
});
it('shows closed scope evidence without retaining an old prompt', async () => {
  api.pending.mockRejectedValue(new DomainPolicyError('BROWSER_DOMAIN_SESSION_CLOSED', 410));
  const h = harness();
  const { result } = renderHook(() => useDomainApprovals(binding, true), h);
  await waitFor(() => expect(result.current.kind).toBe('closed'));
  expect(result.current.pending).toEqual([]);
});

it('discards a late decision receipt after a restart instead of refreshing the next session', async () => {
  let finish!: (value: { outcome: string; code: string; policyRevision: string; authorizationState: string }) => void;
  api.decide.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const h = harness();
  const { result, rerender } = renderHook(({ value }) => useDomainApprovals(value, true), {
    ...h,
    initialProps: { value: binding }
  });
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.decide(requestId, 'SESSION_ALLOW');
  });
  api.pending.mockResolvedValue({ ...ready(), status: 'UNSUPPORTED', capability: 'UNVERIFIED', pending: [] });
  rerender({ value: { ...binding, sessionKey: 'run-next' } });
  await waitFor(() => expect(result.current.kind).toBe('unsupported'));
  const reads = api.pending.mock.calls.length;
  await act(async () => {
    finish({
      outcome: 'ALLOW',
      code: 'BROWSER_DOMAIN_SESSION_ALLOW',
      policyRevision: '2',
      authorizationState: 'APPLIED'
    });
    await pending;
  });
  expect(result.current.kind).toBe('unsupported');
  expect(result.current.busyRequestId).toBeUndefined();
  expect(api.pending).toHaveBeenCalledTimes(reads);
});
it('does not expose permanent rules or stale write callbacks after workbench admission loss', async () => {
  const h = harness();
  const { result } = renderHook(useDomainRules, h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  act(() => result.current.open({ origin, decision: 'ALLOW' }));
  const staleSave = result.current.save;
  act(() => h.replace({ ...workbenchSession, roles: ['USER'] }));
  expect(result.current.kind).toBe('permission');
  expect(result.current.rows).toEqual([]);
  expect(result.current.editor).toBeUndefined();
  await act(() => staleSave({ origin, decision: 'DENY' }));
  expect(api.save).not.toHaveBeenCalled();
});

it('does not publish a late permanent rule write receipt after workbench admission loss', async () => {
  let finish!: (value: { revision: number; origins: Record<string, string> }) => void;
  api.save.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const h = harness();
  const { result } = renderHook(useDomainRules, h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  act(() => result.current.open({ origin, decision: 'ALLOW' }));
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.save({ origin, decision: 'DENY' });
  });
  const publish = vi.spyOn(h.client, 'setQueryData');
  act(() => h.replace({ ...workbenchSession, roles: ['USER'] }));
  await act(async () => {
    finish({ revision: 2, origins: { [origin]: 'DENY' } });
    await pending;
  });
  expect(result.current.kind).toBe('permission');
  expect(result.current.rows).toEqual([]);
  expect(result.current.editor).toBeUndefined();
  expect(publish).not.toHaveBeenCalled();
});
it('does not revive an old editor callback after switching away from and back to the same workspace', async () => {
  const h = harness();
  const { result } = renderHook(useDomainRules, h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  act(() => result.current.open({ origin, decision: 'ALLOW' }));
  const staleSave = result.current.save;
  act(() => h.replace({ ...workbenchSession, workspaceId: 'workspace-b' }));
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  act(() => h.replace(workbenchSession));
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  expect(result.current.editor).toBeUndefined();
  await act(() => staleSave({ origin, decision: 'DENY' }));
  expect(api.save).not.toHaveBeenCalled();
});
it('retains the editor CAS revision and requires a new explicit edit after a conflict', async () => {
  const h = harness();
  const { result } = renderHook(useDomainRules, h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  act(() => result.current.open({ origin, decision: 'ALLOW' }));
  api.save.mockRejectedValueOnce(new DomainPolicyError('BROWSER_DOMAIN_POLICY_CONFLICT', 409));
  api.rules.mockResolvedValue({ revision: 2, origins: { [origin]: 'DENY' } });
  await act(() => result.current.save({ origin, decision: 'DENY' }));
  await waitFor(() => expect(result.current.error?.kind).toBe('conflict'));
  expect(api.save).toHaveBeenCalledExactlyOnceWith({ origin, decision: 'DENY' }, 1);
  await act(() => result.current.save({ origin, decision: 'ALLOW' }));
  expect(api.save).toHaveBeenCalledTimes(1);
  act(() => {
    result.current.close();
  });
  act(() => {
    result.current.open({ origin, decision: 'DENY' });
  });
  api.save.mockResolvedValueOnce({ revision: 3, origins: { [origin]: 'ALLOW' } });
  await act(() => result.current.save({ origin, decision: 'ALLOW' }));
  expect(api.save).toHaveBeenLastCalledWith({ origin, decision: 'ALLOW' }, 2);
});

it('does not revive a pending write after a workspace leaves and returns to the same identity', async () => {
  let finish!: (value: { revision: number; origins: Record<string, string> }) => void;
  api.save.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const h = harness();
  const { result } = renderHook(useDomainRules, h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  act(() => result.current.open({ origin, decision: 'ALLOW' }));
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.save({ origin, decision: 'DENY' });
  });
  expect(result.current.busy).toBe(true);
  act(() => h.replace({ ...workbenchSession, workspaceId: 'workspace-b' }));
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  act(() => h.replace(workbenchSession));
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  expect(result.current.busy).toBe(false);
  await act(async () => {
    finish({ revision: 2, origins: { [origin]: 'DENY' } });
    await pending;
  });
  expect(result.current.rows).toEqual([{ origin, decision: 'ALLOW' }]);
});

it.each(['BROWSER_DOMAIN_INTENT_EXPIRED', 'BROWSER_DOMAIN_INTENT_STALE'])(
  'recovers the same live scope after %s and a fresh successful pending read',
  async code => {
    const h = harness();
    const { result } = renderHook(() => useDomainApprovals(binding, true), h);
    await waitFor(() => expect(result.current.kind).toBe('ready'));
    const nextId = '44444444-4444-4444-8444-444444444444';
    const next = ready();
    api.decide.mockRejectedValueOnce(new DomainPolicyError(code, 410));
    api.pending.mockResolvedValue({ ...next, pending: next.pending.map(value => ({ ...value, requestId: nextId })) });
    await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
    await waitFor(() => expect(result.current.pending.map(value => value.requestId)).toEqual([nextId]));
    expect(result.current.kind).toBe('ready');
    expect(result.current.error).toBeUndefined();
    expect(api.decide).toHaveBeenCalledTimes(1);
    await act(() => result.current.decide(nextId, 'SESSION_ALLOW'));
    expect(api.decide).toHaveBeenLastCalledWith(binding, nextId, 'SESSION_ALLOW', '1');
  }
);
it('removes a stale prompt while its recovery read is unavailable and keeps manual refresh possible', async () => {
  const h = harness();
  const { result } = renderHook(() => useDomainApprovals(binding, true), h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  api.decide.mockRejectedValueOnce(new DomainPolicyError('BROWSER_DOMAIN_INTENT_STALE', 410));
  api.pending.mockRejectedValueOnce(new DomainPolicyError('BROWSER_DOMAIN_TRANSPORT_UNAVAILABLE', 503));
  await act(() => result.current.decide(requestId, 'DENY_RUN'));
  await waitFor(() => expect(result.current.kind).toBe('waiting'));
  expect(result.current.pending).toEqual([]);
  expect(result.current.error?.kind).toBe('expired');
  await act(() => result.current.decide(requestId, 'DENY_RUN'));
  expect(api.decide).toHaveBeenCalledTimes(1);
  const fresh = ready();
  api.pending.mockResolvedValue({
    ...fresh,
    pending: fresh.pending.map(item => ({ ...item, requestId: '55555555-5555-4555-8555-555555555555' }))
  });
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  expect(result.current.error).toBeUndefined();
});
it('retains actual session closure when the recovery read also returns session-closed', async () => {
  const h = harness();
  const { result } = renderHook(() => useDomainApprovals(binding, true), h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  api.decide.mockRejectedValueOnce(new DomainPolicyError('BROWSER_DOMAIN_SESSION_CLOSED', 410));
  api.pending.mockRejectedValue(new DomainPolicyError('BROWSER_DOMAIN_SESSION_CLOSED', 410));
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  await waitFor(() => expect(result.current.kind).toBe('closed'));
  expect(result.current.pending).toEqual([]);
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  expect(api.decide).toHaveBeenCalledTimes(1);
});

it.each([
  ['BROWSER_DOMAIN_SESSION_CLOSED', 410, 'closed'],
  ['BROWSER_DOMAIN_WORKBENCH_REQUIRED', 403, 'permission']
] as const)('shows authoritative %s after an expired decision', async (code, status, kind) => {
  const h = harness();
  const { result } = renderHook(() => useDomainApprovals(binding, true), h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  api.decide.mockRejectedValueOnce(new DomainPolicyError('BROWSER_DOMAIN_INTENT_EXPIRED', 410));
  api.pending.mockRejectedValue(new DomainPolicyError(code, status));
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  await waitFor(() => expect(result.current.kind).toBe(kind));
  expect(result.current.error?.code).toBe(code);
  expect(result.current.pending).toEqual([]);
});

it.each([
  ['BROWSER_DOMAIN_REQUEST_INVALID', 400, 'invalid'],
  ['BROWSER_DOMAIN_WORKBENCH_REQUIRED', 403, 'permission'],
  ['BROWSER_DOMAIN_SESSION_CLOSED', 410, 'closed']
] as const)('does not erase a decision failure %s after a successful read', async (code, status, kind) => {
  const h = harness();
  const { result } = renderHook(() => useDomainApprovals(binding, true), h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  api.decide.mockRejectedValueOnce(new DomainPolicyError(code, status));
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  await waitFor(() => expect(api.pending).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current.error?.kind).toBe(kind));
});

it('retains retry-navigation feedback after policy sync and fences it on session changes', async () => {
  const h = harness();
  const { result, rerender } = renderHook(({ value }) => useDomainApprovals(value, true), {
    ...h,
    initialProps: { value: binding }
  });
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  api.decide.mockResolvedValueOnce({
    outcome: 'ALLOW',
    code: 'BROWSER_DOMAIN_POLICY_SYNCED',
    policyRevision: '2',
    authorizationState: 'SYNCED'
  });
  api.pending.mockResolvedValue({ ...ready(), status: 'WAITING', pending: [] });
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  await waitFor(() => expect(result.current.kind).toBe('waiting'));
  expect(result.current.retryNavigation).toBe(true);
  expect(result.current.error).toBeUndefined();
  act(() => result.current.refresh());
  await waitFor(() => expect(api.pending).toHaveBeenCalledTimes(3));
  expect(result.current.retryNavigation).toBe(true);
  rerender({ value: { ...binding, sessionKey: 'run-next' } });
  expect(result.current.retryNavigation).toBe(false);
});

it('does not submit a consumed prompt again while its successful decision is being reconciled', async () => {
  const h = harness();
  const { result } = renderHook(() => useDomainApprovals(binding, true), h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  const staleDecide = result.current.decide;
  api.decide.mockResolvedValueOnce({
    outcome: 'ALLOW',
    code: 'BROWSER_DOMAIN_POLICY_SYNCED',
    policyRevision: '2',
    authorizationState: 'SYNCED'
  });
  api.pending.mockImplementation(() => new Promise(() => undefined));
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  await act(() => staleDecide(requestId, 'SESSION_ALLOW'));
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  expect(api.decide).toHaveBeenCalledTimes(1);
  expect(result.current.pending).toEqual([]);
  expect(result.current.retryNavigation).toBe(true);
});

it.each([
  ['BROWSER_DOMAIN_POLICY_CONFLICT', 409],
  ['BROWSER_DOMAIN_TRANSPORT_UNAVAILABLE', 503]
] as const)('shows authoritative rule permission loss after %s', async (code, status) => {
  const h = harness();
  const { result } = renderHook(useDomainRules, h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  act(() => result.current.open({ origin, decision: 'ALLOW' }));
  api.save.mockRejectedValueOnce(new DomainPolicyError(code, status));
  api.rules.mockRejectedValueOnce(new DomainPolicyError('BROWSER_DOMAIN_WORKBENCH_REQUIRED', 403));
  await act(() => result.current.save({ origin, decision: 'DENY' }));
  await waitFor(() => expect(result.current.kind).toBe('permission'));
  expect(result.current.error?.kind).toBe('permission');
  expect(result.current.rows).toEqual([]);
  expect(result.current.editor).toBeUndefined();
});

it('retains a successful rule receipt when a pre-write read completes later', async () => {
  const h = harness();
  const { result } = renderHook(useDomainRules, h);
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  let finish!: (value: { revision: number; origins: Record<string, string> }) => void;
  const read = new Promise<{ revision: number; origins: Record<string, string> }>(resolve => {
    finish = resolve;
  });
  api.rules.mockReturnValueOnce(read);
  act(() => result.current.refresh());
  await waitFor(() => expect(api.rules).toHaveBeenCalledTimes(2));
  act(() => result.current.open({ origin, decision: 'ALLOW' }));
  api.save.mockResolvedValueOnce({ revision: 2, origins: { [origin]: 'DENY' } });
  await act(() => result.current.save({ origin, decision: 'DENY' }));
  expect(result.current.rows).toEqual([{ origin, decision: 'DENY' }]);
  await act(async () => {
    finish({ revision: 1, origins: { [origin]: 'ALLOW' } });
    await read;
  });
  await waitFor(() => expect(result.current.refreshing).toBe(false));
  expect(result.current.rows).toEqual([{ origin, decision: 'DENY' }]);
});

it.each(['ALLOW', 'DENY'] as const)(
  'keeps a consumed %s prompt hidden across polls and permits a new scope',
  async decision => {
    const h = harness();
    const { result, rerender } = renderHook(({ value }) => useDomainApprovals(value, true), {
      ...h,
      initialProps: { value: binding }
    });
    await waitFor(() => expect(result.current.kind).toBe('ready'));
    const staleDecide = result.current.decide;
    api.decide.mockResolvedValueOnce({
      outcome: decision,
      code: `BROWSER_DOMAIN_SESSION_${decision}`,
      policyRevision: '2',
      authorizationState: 'APPLIED'
    });
    await act(() => result.current.decide(requestId, decision === 'ALLOW' ? 'SESSION_ALLOW' : 'DENY_RUN'));
    await waitFor(() => expect(api.pending).toHaveBeenCalledTimes(2));
    expect(result.current.kind).toBe('waiting');
    expect(result.current.pending).toEqual([]);
    act(() => result.current.refresh());
    await waitFor(() => expect(api.pending).toHaveBeenCalledTimes(3));
    await act(() => staleDecide(requestId, decision === 'ALLOW' ? 'SESSION_ALLOW' : 'DENY_RUN'));
    expect(api.decide).toHaveBeenCalledTimes(1);
    rerender({ value: { ...binding, sessionKey: 'run-next' } });
    await waitFor(() => expect(result.current.kind).toBe('ready'));
    await act(() => staleDecide(requestId, decision === 'ALLOW' ? 'SESSION_ALLOW' : 'DENY_RUN'));
    expect(api.decide).toHaveBeenCalledTimes(1);
    api.decide.mockResolvedValueOnce({
      outcome: decision,
      code: `BROWSER_DOMAIN_SESSION_${decision}`,
      policyRevision: '2',
      authorizationState: 'APPLIED'
    });
    await act(() => result.current.decide(requestId, decision === 'ALLOW' ? 'SESSION_ALLOW' : 'DENY_RUN'));
    expect(api.decide).toHaveBeenCalledTimes(2);
  }
);

it('decides two pending requests separately with mixed outcomes and the refreshed policy revision', async () => {
  const first = ready();
  const secondId = '44444444-4444-4444-8444-444444444444';
  const second = { ...first.pending[0], requestId: secondId, origin: 'https://second.example:443' };
  api.pending.mockResolvedValueOnce({ ...first, pending: [...first.pending, second] });
  api.pending.mockResolvedValue({ ...first, policyRevision: '2', pending: [second] });
  const { result } = renderHook(() => useDomainApprovals(binding, true), harness());
  await waitFor(() => expect(result.current.pending).toHaveLength(2));
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  await waitFor(() => expect(result.current.pending.map(item => item.requestId)).toEqual([secondId]));
  api.decide.mockResolvedValueOnce({
    outcome: 'DENY',
    code: 'BROWSER_DOMAIN_SESSION_DENY',
    policyRevision: '3',
    authorizationState: 'APPLIED'
  });
  await act(() => result.current.decide(secondId, 'DENY_RUN'));
  expect(api.decide.mock.calls).toEqual([
    [binding, requestId, 'SESSION_ALLOW', '1'],
    [binding, secondId, 'DENY_RUN', '2']
  ]);
  expect(result.current.pending).toEqual([]);
  expect(api.save).not.toHaveBeenCalled();
});

it('recovers one expired request without consuming or auto-deciding the other pending request', async () => {
  const first = ready();
  const secondId = '44444444-4444-4444-8444-444444444444';
  const second = { ...first.pending[0], requestId: secondId, origin: 'https://second.example:443' };
  api.pending.mockResolvedValueOnce({ ...first, pending: [...first.pending, second] });
  api.pending.mockResolvedValue({ ...first, policyRevision: '2', pending: [second] });
  api.decide.mockRejectedValueOnce(new DomainPolicyError('BROWSER_DOMAIN_INTENT_EXPIRED', 410));
  const { result } = renderHook(() => useDomainApprovals(binding, true), harness());
  await waitFor(() => expect(result.current.pending).toHaveLength(2));
  const staleDecide = result.current.decide;
  await act(() => result.current.decide(requestId, 'SESSION_ALLOW'));
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  expect(result.current.pending.map(item => item.requestId)).toEqual([secondId]);
  await act(() => staleDecide(requestId, 'SESSION_ALLOW'));
  expect(api.decide).toHaveBeenCalledTimes(1);
  await act(() => result.current.decide(secondId, 'SESSION_ALLOW'));
  expect(api.decide).toHaveBeenLastCalledWith(binding, secondId, 'SESSION_ALLOW', '2');
  expect(api.save).not.toHaveBeenCalled();
});

it('requires another explicit decision after a conflict refresh with two pending requests', async () => {
  const first = ready();
  const secondId = '44444444-4444-4444-8444-444444444444';
  const pending = [
    ...first.pending,
    { ...first.pending[0], requestId: secondId, origin: 'https://second.example:443' }
  ];
  api.pending.mockResolvedValueOnce({ ...first, pending });
  api.pending.mockResolvedValue({ ...first, pending, policyRevision: '7' });
  api.decide.mockRejectedValueOnce(new DomainPolicyError('BROWSER_DOMAIN_POLICY_CONFLICT', 409));
  const { result } = renderHook(() => useDomainApprovals(binding, true), harness());
  await waitFor(() => expect(result.current.pending).toHaveLength(2));
  await act(() => result.current.decide(requestId, 'DENY_RUN'));
  await waitFor(() => expect(api.pending).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current.kind).toBe('ready'));
  expect(result.current.pending).toHaveLength(2);
  expect(api.decide).toHaveBeenCalledTimes(1);
  api.decide.mockResolvedValueOnce({
    outcome: 'DENY',
    code: 'BROWSER_DOMAIN_SESSION_DENY',
    policyRevision: '8',
    authorizationState: 'APPLIED'
  });
  await act(() => result.current.decide(requestId, 'DENY_RUN'));
  expect(api.decide).toHaveBeenCalledTimes(2);
  expect(api.decide).toHaveBeenLastCalledWith(binding, requestId, 'DENY_RUN', '7');
  expect(result.current.pending.map(item => item.requestId)).toEqual([secondId]);
});
