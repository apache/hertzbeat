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
import { useState, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import type { UiSession } from '@/core/auth/session-contract';
import { useWorkflowAuthorization } from './use-workflow-authorization';
const api = vi.hoisted(() => ({ future: vi.fn(), commit: vi.fn(), start: vi.fn(), revoke: vi.fn() }));
vi.mock('../api/workflow-authorization-api', () => ({
  reviewWorkflowAuthorization: api.future,
  commitWorkflowAuthorization: api.commit,
  reviewWorkflowStart: api.start,
  revokeWorkflowAuthorization: api.revoke
}));
const id = '11111111-1111-4111-8111-111111111111';
const pendingId = '22222222-2222-4222-8222-222222222222';
const entry = {
  requestId: pendingId,
  targetId: 'browser-1',
  origin: 'https://identity.example:443',
  kind: 'DOCUMENT',
  navigation: 'TOP',
  resourceType: null,
  addresses: ['8.8.8.8'],
  port: 443,
  addressSetFingerprint: 'a'.repeat(64),
  executorZone: 'main-default-collector',
  eligibility: 'APPROVABLE',
  expiresAt: Date.now() + 60000,
  canPersist: true,
  authorization: 'REVIEW_REQUIRED'
};
const review = {
  reviewId: id,
  draftVersion: 2,
  snapshotHash: 'b'.repeat(64),
  policyRevision: '2',
  expiresAt: Date.now() + 60000,
  entries: [entry]
};
const draft = { id, name: 'Draft', draftVersion: 2, publishedVersion: 0, definitionJson: '{}' };
const input = { workflowId: null, expectedDraftVersion: 0, definitionJson: '{}', inputsJson: '{}' };
const session: UiSession = {
  authenticated: true,
  username: 'alice',
  workspaceId: 'workspace-a',
  roles: ['ADMIN'],
  expiresAt: null
};
function harness() {
  let change!: (value: UiSession) => void;
  function Wrapper({ children }: PropsWithChildren) {
    const [value, changed] = useState(session);
    change = changed;
    return (
      <SessionContext.Provider value={{ session: value, loading: false, retry() {} }}>
        {children}
      </SessionContext.Provider>
    );
  }
  return { wrapper: Wrapper, change: (value: UiSession) => change(value) };
}
beforeEach(() => {
  api.future.mockImplementation(() => Promise.resolve(structuredClone(review)));
  api.commit.mockResolvedValue({ status: 'APPLIED', authorized: true, policyRevision: '3' });
  api.revoke.mockResolvedValue({ status: 'APPLIED', authorized: false, policyRevision: '3' });
  api.start.mockResolvedValue({
    reviewId: id,
    snapshotHash: 'c'.repeat(64),
    expiresAt: Date.now() + 60000,
    roots: [{ targetId: 'browser-1', origin: entry.origin, executorZone: entry.executorZone }]
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('completes a current review with no browser targets without writing a policy', async () => {
  api.future.mockResolvedValueOnce({ ...review, entries: [] });
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.kind).toBe('closed'));
  expect(await awaiting).toBe(true);
  expect(api.future).toHaveBeenCalledOnce();
  expect(api.commit).not.toHaveBeenCalled();
});

it('rejects an empty review for a previous draft', async () => {
  api.future.mockResolvedValueOnce({ ...review, draftVersion: 1, entries: [] });
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.error).toBeDefined());
  expect(result.current.view.canSubmit).toBe(false);
  act(() => result.current.view.cancel());
  expect(await awaiting).toBe(false);
  expect(api.commit).not.toHaveBeenCalled();
});

it('does not promote session choices or write future policy before explicit selection and submit', async () => {
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  expect(result.current.view.choices).toEqual({});
  expect(result.current.view.canSubmit).toBe(false);
  expect(api.commit).not.toHaveBeenCalled();
  act(() => result.current.view.select(pendingId, 'ALWAYS_ALLOW'));
  expect(result.current.view.canSubmit).toBe(true);
  await act(() => result.current.view.submit());
  expect(await awaiting).toBe(true);
  expect(api.commit.mock.calls[0]![3]).toEqual([{ requestId: pendingId, choice: 'ALWAYS_ALLOW' }]);
});
it('cancel retains the draft and performs no permanent write', async () => {
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  act(() => result.current.view.cancel());
  expect(await awaiting).toBe(false);
  expect(draft.draftVersion).toBe(2);
  expect(api.commit).not.toHaveBeenCalled();
  expect(api.revoke).not.toHaveBeenCalled();
});
it('admits one review refresh at a time so an older response cannot replace newer evidence', async () => {
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  let finish!: (value: unknown) => void;
  api.future.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const view = result.current.view;
  let first!: Promise<void>, second!: Promise<void>;
  act(() => {
    first = view.refresh();
    second = view.refresh();
  });
  expect(api.future).toHaveBeenCalledTimes(2);
  await act(async () => {
    finish(structuredClone(review));
    await Promise.all([first, second]);
  });
  act(() => result.current.view.cancel());
  expect(await awaiting).toBe(false);
});
it('retries an uncertain commit with the same idempotency key and frozen decisions', async () => {
  api.commit.mockRejectedValueOnce(new TypeError('private transport detail'));
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  act(() => result.current.view.select(pendingId, 'DENY_ALWAYS'));
  await act(() => result.current.view.submit());
  expect(result.current.view.error).toBe('inspection.authorization.unavailable');
  expect(result.current.view.locked).toBe(true);
  act(() => result.current.view.select(pendingId, 'ALWAYS_ALLOW'));
  expect(result.current.view.choices[pendingId]).toBe('DENY_ALWAYS');
  await act(() => result.current.view.submit());
  expect(api.commit.mock.calls[1]!.slice(0, 4)).toEqual(api.commit.mock.calls[0]!.slice(0, 4));
  expect(await awaiting).toBe(true);
});
it('fences late review evidence and continuation after a workspace change', async () => {
  let finish!: (value: unknown) => void;
  api.future.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    })
  );
  const h = harness();
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), h);
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  act(() => h.change({ ...session, workspaceId: 'workspace-b' }));
  expect(await awaiting).toBe(false);
  await act(async () => {
    finish(review);
    await Promise.resolve();
  });
  expect(result.current.view.kind).toBe('closed');
  expect(api.commit).not.toHaveBeenCalled();
});
it('single-root explicit start proceeds without a second prompt or future authorization', async () => {
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let received: string | undefined;
  await act(async () => {
    received = await result.current.start(input);
  });
  expect(received).toBe(id);
  expect(result.current.view.kind).toBe('closed');
  expect(api.commit).not.toHaveBeenCalled();
});
it('old review callbacks cannot act on another review, even in the same workspace', async () => {
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let first!: Promise<boolean>;
  act(() => {
    first = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  const stale = result.current.view;
  act(() => stale.cancel());
  expect(await first).toBe(false);
  let second!: Promise<boolean>;
  act(() => {
    second = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  act(() => stale.select(pendingId, 'ALWAYS_ALLOW'));
  await act(() => stale.submit());
  act(() => stale.cancel());
  expect(result.current.view.kind).toBe('future');
  expect(result.current.view.choices).toEqual({});
  expect(api.commit).not.toHaveBeenCalled();
  act(() => result.current.view.cancel());
  expect(await second).toBe(false);
});
it('multiple roots require the exact server summary and an explicit start confirmation', async () => {
  api.start.mockResolvedValue({
    reviewId: id,
    snapshotHash: 'c'.repeat(64),
    expiresAt: Date.now() + 60000,
    roots: [
      { targetId: 'one', origin: entry.origin, executorZone: entry.executorZone },
      { targetId: 'two', origin: 'https://other.example:443', executorZone: entry.executorZone }
    ]
  });
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<string | undefined>;
  act(() => {
    awaiting = result.current.start(input);
  });
  await waitFor(() => expect(result.current.view.kind).toBe('start'));
  expect(result.current.view.start?.roots).toHaveLength(2);
  await act(() => result.current.view.submit());
  expect(await awaiting).toBe(id);
  expect(api.commit).not.toHaveBeenCalled();
});

const approvedReview = () => ({ ...structuredClone(review), entries: [{ ...entry, authorization: 'APPROVED' }] });
it('does not revoke an unreviewed or unknown target entry', async () => {
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  await act(() => result.current.view.revoke(pendingId));
  await act(() => result.current.view.revoke('33333333-3333-4333-8333-333333333333'));
  expect(api.revoke).not.toHaveBeenCalled();
  act(() => result.current.view.cancel());
  expect(await awaiting).toBe(false);
});
it('revokes the loaded decision once, refreshes its review and keeps the saved draft pending', async () => {
  api.future.mockResolvedValueOnce(approvedReview()).mockResolvedValueOnce({ ...review, policyRevision: '3' });
  let finish!: (value: unknown) => void;
  api.revoke.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>, revoking!: Promise<void>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  act(() => {
    revoking = result.current.view.revoke(pendingId);
  });
  expect(result.current.view.busy).toBe(true);
  await act(() => result.current.view.revoke(pendingId));
  await act(() => result.current.view.submit());
  expect(api.revoke).toHaveBeenCalledTimes(1);
  expect(api.revoke.mock.calls[0]!.slice(0, 3)).toEqual([id, pendingId, '2']);
  expect(api.revoke.mock.calls[0]![3]).toBeInstanceOf(AbortSignal);
  expect(api.commit).not.toHaveBeenCalled();
  await act(async () => {
    finish({ status: 'APPLIED', authorized: false, policyRevision: '3' });
    await revoking;
  });
  expect(result.current.view.future?.policyRevision).toBe('3');
  expect(result.current.view.choices).toEqual({});
  expect(result.current.view.kind).toBe('future');
  expect(draft.draftVersion).toBe(2);
  act(() => result.current.view.cancel());
  expect(await awaiting).toBe(false);
  expect(api.commit).not.toHaveBeenCalled();
});

it.each([
  [new Error('BROWSER_TARGET_POLICY_CONFLICT'), 'inspection.authorization.stale'],
  [new TypeError('private transport detail'), 'inspection.authorization.unavailable']
])('requires a read refresh after a failed revoke without retrying a write', async (error, key) => {
  api.future.mockResolvedValueOnce(approvedReview()).mockResolvedValueOnce({ ...review, policyRevision: '3' });
  api.revoke.mockRejectedValueOnce(error);
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  await act(() => result.current.view.revoke(pendingId));
  expect(result.current.view.error).toBe(key);
  expect(result.current.view.future).toBeUndefined();
  expect(result.current.view.canSubmit).toBe(false);
  await act(() => result.current.view.revoke(pendingId));
  await act(() => result.current.view.submit());
  expect(api.revoke).toHaveBeenCalledTimes(1);
  expect(api.commit).not.toHaveBeenCalled();
  await act(() => result.current.view.refresh());
  expect(result.current.view.future?.policyRevision).toBe('3');
  act(() => result.current.view.cancel());
  expect(await awaiting).toBe(false);
});

it('blocks revocation while a prior commit outcome is uncertain', async () => {
  api.future.mockResolvedValueOnce(approvedReview());
  api.commit.mockRejectedValueOnce(new TypeError('private transport detail'));
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), harness());
  let awaiting!: Promise<boolean>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  await act(() => result.current.view.submit());
  expect(result.current.view.locked).toBe(true);
  await act(() => result.current.view.revoke(pendingId));
  expect(api.revoke).not.toHaveBeenCalled();
  act(() => result.current.view.cancel());
  expect(await awaiting).toBe(false);
});

it('aborts and fences an old revoke acknowledgement after the actor changes', async () => {
  api.future.mockResolvedValueOnce(approvedReview());
  let finish!: (value: unknown) => void;
  api.revoke.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const h = harness();
  const { result } = renderHook(() => useWorkflowAuthorization(() => undefined), h);
  let awaiting!: Promise<boolean>, revoking!: Promise<void>;
  act(() => {
    awaiting = result.current.future(draft);
  });
  await waitFor(() => expect(result.current.view.future).toBeDefined());
  const stale = result.current.view;
  act(() => {
    revoking = stale.revoke(pendingId);
  });
  const signal = api.revoke.mock.calls[0]![3] as AbortSignal;
  act(() => h.change({ ...session, workspaceId: 'workspace-b' }));
  expect(await awaiting).toBe(false);
  expect(signal.aborted).toBe(true);
  await act(async () => {
    finish({ status: 'APPLIED', authorized: false, policyRevision: '3' });
    await revoking;
  });
  expect(result.current.view.kind).toBe('closed');
  expect(api.future).toHaveBeenCalledTimes(1);
  expect(api.commit).not.toHaveBeenCalled();
});
