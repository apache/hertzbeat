/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PropsWithChildren } from 'react';
import { useDirectRecordingRules } from './use-direct-recording-rules';
import { reviewDirectRecordingRules, revokeDirectRecordingRule } from '../api/direct-recording-rules-api';
import { DomainPolicyError } from '../api/domain-policy-api';
vi.mock('./use-domain-policy-access', () => ({
  useDomainPolicyAccess: () => ({
    identity: 'owner-a',
    canUse: true,
    loading: false
  })
}));
vi.mock('../api/direct-recording-rules-api', () => ({
  reviewDirectRecordingRules: vi.fn(),
  revokeDirectRecordingRule: vi.fn()
}));
const entry = {
  ruleId: 'a'.repeat(64),
  origin: 'https://login.example:443',
  kind: 'DOCUMENT' as const,
  decision: 'DENY' as const,
  addresses: [],
  executorZone: 'main-default-collector',
  policyRevision: '7',
  environmentId: 'b'.repeat(64)
};
const result = { origin: 'https://app.example:443', entries: [entry] };
function wrapper({ children }: PropsWithChildren) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
beforeEach(() => {
  vi.mocked(reviewDirectRecordingRules).mockReset().mockResolvedValue(result);
  vi.mocked(revokeDirectRecordingRule).mockReset();
});
afterEach(cleanup);
it('does not query until opened and sends no URL secrets; changing origin clears data', async () => {
  const hook = renderHook(({ target }) => useDirectRecordingRules(target, true), {
    wrapper,
    initialProps: { target: 'https://app.example/private?secret=x' }
  });
  expect(reviewDirectRecordingRules).not.toHaveBeenCalled();
  act(() => hook.result.current.open());
  await waitFor(() => expect(hook.result.current.kind).toBe('ready'));
  expect(vi.mocked(reviewDirectRecordingRules).mock.calls[0]![0]).toBe(result.origin);
  hook.rerender({ target: 'https://other.example/' });
  expect(hook.result.current.entries).toEqual([]);
  expect(hook.result.current.opened).toBe(false);
});
it('keeps failure visible and refreshes on stale revision instead of pretending removal succeeded', async () => {
  vi.mocked(revokeDirectRecordingRule).mockRejectedValue(new DomainPolicyError('BROWSER_TARGET_POLICY_CONFLICT', 409));
  const hook = renderHook(() => useDirectRecordingRules('https://app.example/', true), { wrapper });
  act(() => hook.result.current.open());
  await waitFor(() => expect(hook.result.current.kind).toBe('ready'));
  await act(async () => {
    await hook.result.current.revoke(entry);
  });
  await waitFor(() => expect(reviewDirectRecordingRules).toHaveBeenCalledTimes(2));
  expect(hook.result.current.error?.kind).toBe('conflict');
  await waitFor(() => expect(hook.result.current.entries).toHaveLength(1));
});
