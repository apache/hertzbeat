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
import {
  DomainPolicyError,
  decideDomainApproval,
  deleteDomainRule,
  domainPolicyFailure,
  loadDomainApprovals,
  loadDomainRules,
  saveDomainRule
} from './domain-policy-api';
import { domainApprovalsSchema } from './domain-policy-schema';

const http = vi.hoisted(() => vi.fn<(path: string, input?: RequestInit) => Promise<Response>>());
vi.mock('@/core/http/http-client', () => ({ apiFetch: http }));
const binding = {
  recordingId: '11111111-1111-4111-8111-111111111111',
  clientId: '22222222-2222-4222-8222-222222222222',
  sessionKey: 'public-run'
};
const requestId = '33333333-3333-4333-8333-333333333333';
const snapshot = {
  status: 'READY',
  capability: 'VERIFIED',
  code: 'BROWSER_DOMAIN_APPROVAL_REQUIRED',
  expiresAt: 1900000002000,
  policyRevision: '2',
  pending: [
    {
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
    }
  ]
};
const message = (data: unknown, status = 200, msg: string | null = null) =>
  new Response(JSON.stringify({ code: status === 200 ? 0 : -1, data, msg }), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
afterEach(() => vi.clearAllMocks());

it('uses same-origin transport and the current document client header without any target URL or private context', async () => {
  http.mockResolvedValue(message(snapshot));
  expect(await loadDomainApprovals(binding)).toEqual(snapshot);
  const [path, input] = http.mock.calls[0]!;
  expect(path).toBe(`/api/browser-domain-approvals/recordings/${binding.recordingId}/pending`);
  expect(new Headers(input!.headers).get('X-HertzBeat-Recording-Client')).toBe(binding.clientId);
  expect(new Headers(input!.headers).has('Authorization')).toBe(false);
  expect(input!.cache).toBe('no-store');
  expect(JSON.stringify(input)).not.toContain(binding.sessionKey);
});
it('accepts bounded child target lineage while rejecting control characters in displayed metadata', () => {
  const pending = { ...snapshot.pending[0], targetId: `${'a'.repeat(150)}/browser-1` };
  expect(domainApprovalsSchema.safeParse({ ...snapshot, pending: [pending] }).success).toBe(true);
  expect(
    domainApprovalsSchema.safeParse({ ...snapshot, pending: [{ ...pending, targetId: 'child/target\nextra' }] }).success
  ).toBe(false);
  expect(
    domainApprovalsSchema.safeParse({ ...snapshot, pending: [{ ...pending, targetId: 'a'.repeat(201) }] }).success
  ).toBe(false);
});
it('posts only a decision against an existing server pending identity', async () => {
  http.mockResolvedValue(
    message({
      outcome: 'DENY',
      code: 'BROWSER_DOMAIN_SESSION_DENY',
      policyRevision: '3',
      authorizationState: 'APPLIED'
    })
  );
  await decideDomainApproval(binding, requestId, 'DENY_RUN', '2');
  const [path, input] = http.mock.calls[0]!;
  expect(path).toBe(`/api/browser-domain-approvals/recordings/${binding.recordingId}/decisions/${requestId}`);
  expect(input!.method).toBe('POST');
  if (typeof input?.body !== 'string') throw new Error('JSON request body required');
  expect(JSON.parse(input.body)).toEqual({ choice: 'DENY_RUN', expectedPolicyRevision: '2' });
});
it('keeps the origin and CAS version in the DELETE body', async () => {
  http.mockResolvedValue(message({ revision: 4, origins: {} }));
  await deleteDomainRule('https://identity.example:443', 3);
  const [path, input] = http.mock.calls[0]!;
  expect(path).toBe('/api/browser-domain-policies/main-default-collector/rules');
  expect(input!.method).toBe('DELETE');
  if (typeof input?.body !== 'string') throw new Error('JSON request body required');
  expect(JSON.parse(input.body)).toEqual({ origin: 'https://identity.example:443', expectedRevision: 3 });
});
it('saves only an exact origin decision and the observed durable policy revision', async () => {
  const rule = { origin: 'https://identity.example:443', decision: 'DENY' as const };
  const updated = { revision: 4, origins: { [rule.origin]: rule.decision } };
  http.mockResolvedValue(message(updated));
  expect(await saveDomainRule(rule, 3)).toEqual(updated);
  const [path, input] = http.mock.calls[0]!;
  expect(path).toBe('/api/browser-domain-policies/main-default-collector/rules');
  expect(input!.method).toBe('PUT');
  expect(JSON.parse(input!.body as string)).toEqual({ ...rule, expectedRevision: 3 });
});
it.each([
  { ...snapshot, token: 'synthetic-private-token' },
  { ...snapshot, contextId: 'synthetic-private-context' },
  { ...snapshot, capability: 'UNVERIFIED' },
  { ...snapshot, pending: [{ ...snapshot.pending[0], origin: 'https://identity.example.:443' }] },
  { ...snapshot, pending: [{ ...snapshot.pending[0], kind: 'SUBRESOURCE' }] },
  {
    ...snapshot,
    pending: [{ ...snapshot.pending[0], origin: 'https://identity.example/callback?token=synthetic-private-token' }]
  },
  { ...snapshot, pending: [{ ...snapshot.pending[0], expiresAt: snapshot.expiresAt + 1 }] }
])('rejects an unsafe or contradictory response before rendering it', async value => {
  http.mockResolvedValue(message(value));
  await expect(loadDomainApprovals(binding)).rejects.toThrow('BROWSER_DOMAIN_RESPONSE_INVALID');
  expect(domainApprovalsSchema.safeParse(value).success).toBe(false);
});
it('classifies permission and CAS failures using fixed codes without exposing a backend message', async () => {
  http.mockResolvedValueOnce(message(null, 409, 'BROWSER_DOMAIN_POLICY_CONFLICT'));
  const conflict = await loadDomainRules().catch(error => domainPolicyFailure(error));
  expect(conflict).toEqual({ kind: 'conflict', code: 'BROWSER_DOMAIN_POLICY_CONFLICT' });
  http.mockResolvedValueOnce(message(null, 403, 'synthetic-private-token'));
  const forbidden = await loadDomainRules().catch(error => domainPolicyFailure(error));
  expect(forbidden).toEqual({ kind: 'permission', code: 'BROWSER_DOMAIN_REQUEST_FAILED' });
  expect(JSON.stringify(forbidden)).not.toContain('synthetic-private-token');
});
it('reports a permanent navigation denial without introducing a separate privilege tier', async () => {
  http.mockResolvedValue(message(null, 409, 'BROWSER_DOMAIN_PERMANENT_DENY'));
  expect(await loadDomainRules().catch(error => domainPolicyFailure(error))).toEqual({
    kind: 'blocked',
    code: 'BROWSER_DOMAIN_PERMANENT_DENY'
  });
});

it('rejects an uncanonical root-dot permission rule instead of hiding an alias collision', async () => {
  http.mockResolvedValue(message({ revision: 4, origins: { 'https://identity.example.:443': 'ALLOW' } }));
  await expect(loadDomainRules()).rejects.toThrow('BROWSER_DOMAIN_RESPONSE_INVALID');
});

it.each(['BROWSER_DOMAIN_INTENT_EXPIRED', 'BROWSER_DOMAIN_INTENT_STALE'])(
  'classifies live-scope HTTP410 %s as a failed intent rather than a closed browser',
  code => {
    expect(domainPolicyFailure(new DomainPolicyError(code, 410))).toEqual({ kind: 'expired', code });
    expect(domainPolicyFailure(new DomainPolicyError(code, 403)).kind).toBe('permission');
  }
);
it.each([
  'BROWSER_DOMAIN_SESSION_CLOSED',
  'BROWSER_DOMAIN_SESSION_EXPIRED',
  'BROWSER_DOMAIN_SESSION_REVOKED',
  'BROWSER_DOMAIN_UNKNOWN'
])('keeps non-intent HTTP410 %s fail-closed', code => {
  expect(domainPolicyFailure(new DomainPolicyError(code, 410))).toEqual({ kind: 'closed', code });
});
