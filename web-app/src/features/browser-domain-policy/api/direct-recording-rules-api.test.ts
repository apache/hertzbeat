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

import { beforeEach, expect, it, vi } from 'vitest';
import { reviewDirectRecordingRules, revokeDirectRecordingRule } from './direct-recording-rules-api';
import { apiFetch } from '@/core/http/http-client';
vi.mock('@/core/http/http-client', () => ({ apiFetch: vi.fn() }));
const origin = 'https://app.example:443';
const entry = {
  ruleId: 'a'.repeat(64),
  origin: 'https://login.example:443',
  kind: 'DOCUMENT',
  decision: 'DENY',
  addresses: [],
  executorZone: 'main-default-collector',
  policyRevision: '7',
  environmentId: 'b'.repeat(64)
};
beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
});
it('posts only canonical origin and validates remembered rule evidence', async () => {
  vi.mocked(apiFetch).mockResolvedValue(new Response(JSON.stringify({ code: 0, data: { origin, entries: [entry] } })));
  expect((await reviewDirectRecordingRules(origin)).entries[0]).toEqual(entry);
  const [path, request] = vi.mocked(apiFetch).mock.calls[0]!;
  expect(path).toBe('/api/browser-domain-policies/direct-recording/review');
  expect(request?.body).toBe(JSON.stringify({ origin }));
  expect(request?.method).toBe('POST');
});
it('revoke carries exact rule id and revision and propagates conflict', async () => {
  vi.mocked(apiFetch).mockResolvedValue(
    new Response(JSON.stringify({ code: 1, msg: 'BROWSER_TARGET_POLICY_CONFLICT' }), { status: 409 })
  );
  await expect(revokeDirectRecordingRule(origin, entry.ruleId, '7')).rejects.toMatchObject({
    code: 'BROWSER_TARGET_POLICY_CONFLICT'
  });
  expect(JSON.parse(vi.mocked(apiFetch).mock.calls[0]![1]!.body as string)).toEqual({
    origin,
    ruleId: entry.ruleId,
    expectedPolicyRevision: '7'
  });
});
it('rejects response origins carrying paths and unknown decision values', async () => {
  vi.mocked(apiFetch).mockResolvedValue(
    new Response(
      JSON.stringify({
        code: 0,
        data: { origin, entries: [{ ...entry, decision: 'TRUST_ALL' }] }
      })
    )
  );
  await expect(reviewDirectRecordingRules(origin)).rejects.toMatchObject({
    code: 'BROWSER_DOMAIN_RESPONSE_INVALID'
  });
  expect(() => reviewDirectRecordingRules(origin + '/secret')).toThrow();
});
