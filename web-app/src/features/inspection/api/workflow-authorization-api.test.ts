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
import type { FutureAuthorizationEntry, FutureAuthorizationReview } from '../model/workflow-authorization';
import {
  commitWorkflowAuthorization,
  revokeWorkflowAuthorization,
  reviewWorkflowAuthorization,
  reviewWorkflowStart
} from './workflow-authorization-api';
const { post, request } = vi.hoisted(() => ({ post: vi.fn(), request: vi.fn() }));
vi.mock('@/core/http/api-message', async importOriginal => ({
  ...(await importOriginal<typeof import('@/core/http/api-message')>()),
  apiMessagePostWithErrorEnvelope: post
}));
vi.mock('@/core/http/http-client', () => ({ apiFetch: request }));
const id = '11111111-1111-4111-8111-111111111111';
const entry: FutureAuthorizationEntry = {
  requestId: '22222222-2222-4222-8222-222222222222',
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
  expiresAt: 1900000000000,
  canPersist: true,
  authorization: 'REVIEW_REQUIRED'
};
const review: FutureAuthorizationReview = {
  reviewId: id,
  draftVersion: 2,
  snapshotHash: 'b'.repeat(64),
  policyRevision: '9007199254740993',
  expiresAt: 1900000000000,
  entries: [entry]
};
const draft = { id, draftVersion: 2, publishedVersion: 0, name: 'Draft', definitionJson: '{}' };
afterEach(() => vi.clearAllMocks());
it('requests a new immutable review only for the acknowledged draft version and source reference', async () => {
  post.mockResolvedValue(review);
  expect(await reviewWorkflowAuthorization(draft, null)).toEqual(review);
  expect(post).toHaveBeenCalledWith(
    `/api/inspection-workflows/${id}/authorization-review`,
    { expectedDraftVersion: 2, sourceRecordingId: null },
    {}
  );
});
it('commits only reviewed request IDs, explicit future choices and the exact revision', async () => {
  post.mockResolvedValue({ policyRevision: '9007199254740994', status: 'APPLIED', authorized: false });
  const decisions = [{ requestId: entry.requestId, choice: 'DENY_ALWAYS' as const }];
  expect(await commitWorkflowAuthorization(id, review, id, decisions)).toEqual({
    policyRevision: '9007199254740994',
    status: 'APPLIED',
    authorized: false
  });
  expect(post.mock.calls[0]![1]).toEqual({
    clientRequestId: id,
    reviewId: id,
    expectedPolicyRevision: review.policyRevision,
    decisions
  });
  expect(JSON.stringify(post.mock.calls[0]![1])).not.toContain(entry.origin);
});
it('never accepts a session choice as future permission', () => {
  expect(() =>
    commitWorkflowAuthorization(id, review, id, [
      { requestId: entry.requestId, choice: 'SESSION_ALLOW' as 'ALWAYS_ALLOW' }
    ])
  ).toThrow();
  expect(post).not.toHaveBeenCalled();
});
it.each([
  { ...review, entries: Array(129).fill(entry) },
  { ...review, entries: [{ ...entry, origin: 'https://identity.example/callback?token=secret' }] },
  { ...review, entries: [{ ...entry, body: 'secret' }] },
  { ...review, policyRevision: 42 }
])('rejects unsafe or unbounded future evidence', async value => {
  post.mockResolvedValue(value);
  await expect(reviewWorkflowAuthorization(draft, null)).rejects.toThrow();
});
it('accepts only a bounded server-extracted start target summary', async () => {
  const input = { workflowId: null, expectedDraftVersion: 0, definitionJson: '{}', inputsJson: '{}' };
  const response = {
    reviewId: id,
    snapshotHash: 'b'.repeat(64),
    expiresAt: 1900000000000,
    roots: [{ targetId: 'browser-1', origin: entry.origin, executorZone: entry.executorZone }]
  };
  post.mockResolvedValueOnce(response);
  expect(await reviewWorkflowStart(input)).toEqual(response);
  expect(post.mock.calls[0]![1]).toEqual(input);
  post.mockResolvedValueOnce({ ...response, roots: Array(65).fill(response.roots[0]) });
  await expect(reviewWorkflowStart(input)).rejects.toThrow();
});

it('revokes only the loaded rule identity and decimal revision with the current abort signal', async () => {
  const reply = { policyRevision: '9007199254740994', status: 'APPLIED', authorized: false };
  request.mockResolvedValue(new Response(JSON.stringify({ code: 0, data: reply })));
  const abort = new AbortController();
  expect(await revokeWorkflowAuthorization(id, entry.requestId, review.policyRevision, abort.signal)).toEqual(reply);
  const [path, input] = request.mock.calls[0]!;
  expect(path).toBe(`/api/inspection-workflows/${id}/authorizations/${entry.requestId}`);
  expect(input.method).toBe('DELETE');
  expect(input.signal).toBe(abort.signal);
  expect(input.cache).toBe('no-store');
  expect(input.body).toBe(JSON.stringify({ expectedPolicyRevision: review.policyRevision }));
});

it('preserves a revoke conflict and rejects an authority-upgrading acknowledgement', async () => {
  request.mockResolvedValueOnce(
    new Response(JSON.stringify({ code: 409, msg: 'BROWSER_TARGET_POLICY_CONFLICT', data: null }), { status: 409 })
  );
  await expect(revokeWorkflowAuthorization(id, entry.requestId, review.policyRevision)).rejects.toMatchObject({
    message: 'BROWSER_TARGET_POLICY_CONFLICT',
    status: 409
  });
  request.mockResolvedValueOnce(
    new Response(JSON.stringify({ code: 0, data: { policyRevision: '3', status: 'APPLIED', authorized: true } }))
  );
  await expect(revokeWorkflowAuthorization(id, entry.requestId, review.policyRevision)).rejects.toThrow();
});

it('keeps untrusted revoke response text outside the public error code', async () => {
  request.mockResolvedValueOnce(
    new Response(JSON.stringify({ code: 500, msg: 'synthetic-private-response', data: null }), { status: 500 })
  );
  await expect(revokeWorkflowAuthorization(id, entry.requestId, review.policyRevision)).rejects.toMatchObject({
    message: 'BROWSER_TARGET_REQUEST_FAILED',
    status: 500
  });
  request.mockResolvedValueOnce(new Response('synthetic-private-response', { status: 502 }));
  await expect(revokeWorkflowAuthorization(id, entry.requestId, review.policyRevision)).rejects.toMatchObject({
    message: 'Invalid API response',
    status: 502
  });
});
