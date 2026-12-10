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
import { afterEach, expect, it, vi } from 'vitest';
import { decideDomainApproval, domainPolicyFailure, DomainPolicyError, loadDomainApprovals } from './domain-policy-api';
import { domainApprovalsSchema } from './domain-policy-schema';

const http = vi.hoisted(() => vi.fn<(path: string, input?: RequestInit) => Promise<Response>>());
vi.mock('@/core/http/http-client', () => ({ apiFetch: http }));
const binding = {
  recordingId: '11111111-1111-4111-8111-111111111111',
  clientId: '22222222-2222-4222-8222-222222222222',
  sessionKey: 'session'
};
const requestId = '33333333-3333-4333-8333-333333333333';
const pending = {
  requestId,
  targetId: 'browser-1',
  origin: 'https://identity.example:443',
  kind: 'DOCUMENT',
  navigation: 'POPUP',
  resourceType: null,
  addresses: ['8.8.8.8'],
  port: 443,
  addressSetFingerprint: 'a'.repeat(64),
  executorZone: 'main-default-collector',
  eligibility: 'APPROVABLE',
  expiresAt: 1900000001000,
  canPersist: false
};
const snapshot = {
  status: 'READY',
  capability: 'VERIFIED',
  code: 'BROWSER_TARGET_AUTHORIZATION_REQUIRED',
  expiresAt: 1900000002000,
  policyRevision: '9007199254740993',
  pending: [pending]
};
const message = (data: unknown) =>
  new Response(JSON.stringify({ code: 0, data, msg: null }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
afterEach(() => vi.clearAllMocks());

it('parses bounded target evidence and retains the exact decimal policy revision', async () => {
  http.mockResolvedValue(message(snapshot));
  expect(await loadDomainApprovals(binding)).toEqual(snapshot);
});

it.each(['SESSION_ALLOW', 'ALWAYS_ALLOW', 'DENY_RUN', 'DENY_ALWAYS'] as const)(
  'posts only the server pending ID, explicit %s and observed revision',
  async choice => {
    http.mockResolvedValue(
      message({
        outcome: choice.includes('ALLOW') ? 'ALLOW' : 'DENY',
        code: 'BROWSER_TARGET_POLICY_APPLIED',
        policyRevision: '9007199254740994',
        authorizationState: 'APPLIED'
      })
    );
    await decideDomainApproval(binding, requestId, choice, snapshot.policyRevision);
    expect(JSON.parse(http.mock.calls[0]![1]!.body as string)).toEqual({
      choice,
      expectedPolicyRevision: snapshot.policyRevision
    });
  }
);

it.each([
  { ...snapshot, policyRevision: 2 },
  { ...snapshot, pending: [{ ...pending, addresses: ['not-an-address'] }] },
  { ...snapshot, pending: [{ ...pending, origin: 'https://identity.example/callback?code=secret' }] },
  { ...snapshot, pending: [{ ...pending, port: 8443 }] },
  { ...snapshot, pending: Array(33).fill(pending) },
  { ...snapshot, pending: [{ ...pending, headers: { Authorization: 'secret' } }] }
])('rejects unsafe metadata at the API boundary', value => {
  expect(domainApprovalsSchema.safeParse(value).success).toBe(false);
});

it.each(['BROWSER_TARGET_INTENT_EXPIRED', 'BROWSER_TARGET_INTENT_STALE'])(
  'treats HTTP410 %s as one expired intent',
  code => {
    expect(domainPolicyFailure(new DomainPolicyError(code, 410))).toEqual({ kind: 'expired', code });
  }
);
