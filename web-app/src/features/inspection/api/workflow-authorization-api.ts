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
import { z } from 'zod';
import { ApiMessageError, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import { apiFetch } from '@/core/http/http-client';
import {
  domainPendingSchema,
  domainPolicyRevisionSchema,
  domainEpochMillisSchema
} from '@/features/browser-domain-policy';
import type {
  FutureAuthorizationChoice,
  FutureAuthorizationReview,
  StartAuthorizationInput,
  StartAuthorizationReview
} from '../model/workflow-authorization';
import type { WorkflowDraft } from '../model/workflow-contract';

const root = '/api/inspection-workflows';
const identifier = z.string().uuid();
const entry = domainPendingSchema
  .extend({
    kind: z.enum(['DOCUMENT', 'PRIVATE_RESOURCE', 'PUBLIC_RESOURCE']),
    authorization: z.enum(['APPROVED', 'DENIED', 'REVIEW_REQUIRED', 'AUTO_PUBLIC'])
  })
  .refine(
    value =>
      Number(value.origin.slice(value.origin.lastIndexOf(':') + 1)) === value.port &&
      new Set(value.addresses).size === value.addresses.length &&
      (value.eligibility !== 'APPROVABLE' || value.addresses.length > 0)
  );
const futureReview = z
  .object({
    reviewId: identifier,
    draftVersion: z.number().int().positive(),
    snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
    policyRevision: domainPolicyRevisionSchema,
    expiresAt: domainEpochMillisSchema,
    entries: z.array(entry).max(128)
  })
  .strict()
  .refine(
    value => new Set(value.entries.map(item => item.requestId)).size === value.entries.length
  ) satisfies z.ZodType<FutureAuthorizationReview>;
const choiceWrite = z.object({ requestId: identifier, choice: z.enum(['ALWAYS_ALLOW', 'DENY_ALWAYS']) }).strict();
const commit = z
  .object({ policyRevision: domainPolicyRevisionSchema, status: z.literal('APPLIED'), authorized: z.boolean() })
  .strict();
const revokeEnvelope = z
  .object({ code: z.number().int(), msg: z.string().nullish(), data: z.unknown().optional() })
  .strict();
const startInput = z
  .object({
    workflowId: identifier.nullable(),
    expectedDraftVersion: z.number().int().nonnegative(),
    definitionJson: z.string().max(1048576),
    inputsJson: z.string().max(1048576)
  })
  .strict();
const startReview = z
  .object({
    reviewId: identifier,
    snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
    expiresAt: domainEpochMillisSchema,
    roots: z.array(domainPendingSchema.pick({ targetId: true, origin: true, executorZone: true })).max(64)
  })
  .strict() satisfies z.ZodType<StartAuthorizationReview>;

const workflowAuthorizationReviewEndpoint = (id: string) => `${root}/${identifier.parse(id)}/authorization-review`;
const workflowAuthorizationsEndpoint = (id: string) => `${root}/${identifier.parse(id)}/authorizations`;
const workflowStartReviewEndpoint = `${root}/start-review`;
export const reviewWorkflowAuthorization = (
  draft: WorkflowDraft,
  sourceRecordingId: string | null,
  signal?: AbortSignal
) =>
  apiMessagePostWithErrorEnvelope(
    workflowAuthorizationReviewEndpoint(draft.id),
    {
      expectedDraftVersion: draft.draftVersion,
      sourceRecordingId: sourceRecordingId === null ? null : identifier.parse(sourceRecordingId)
    },
    signal ? { signal } : {}
  ).then(value => futureReview.parse(value));
export const commitWorkflowAuthorization = (
  id: string,
  review: FutureAuthorizationReview,
  clientRequestId: string,
  decisions: { requestId: string; choice: FutureAuthorizationChoice }[],
  signal?: AbortSignal
) =>
  apiMessagePostWithErrorEnvelope(
    workflowAuthorizationsEndpoint(id),
    {
      clientRequestId: identifier.parse(clientRequestId),
      reviewId: identifier.parse(review.reviewId),
      expectedPolicyRevision: domainPolicyRevisionSchema.parse(review.policyRevision),
      decisions: z.array(choiceWrite).max(128).parse(decisions)
    },
    signal ? { signal } : {}
  ).then(value => commit.parse(value));
export async function revokeWorkflowAuthorization(
  id: string,
  requestId: string,
  expectedPolicyRevision: string,
  signal?: AbortSignal
) {
  const response = await apiFetch(`${workflowAuthorizationsEndpoint(id)}/${identifier.parse(requestId)}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedPolicyRevision: domainPolicyRevisionSchema.parse(expectedPolicyRevision) }),
    cache: 'no-store',
    ...(signal ? { signal } : {})
  });
  let message: z.infer<typeof revokeEnvelope>;
  try {
    message = revokeEnvelope.parse(await response.json());
  } catch {
    throw new ApiMessageError('Invalid API response', { status: response.status });
  }
  if (!response.ok || message.code !== 0) {
    const code = /^BROWSER_TARGET_[A-Z_0-9]{1,64}$/.test(message.msg ?? '')
      ? message.msg!
      : 'BROWSER_TARGET_REQUEST_FAILED';
    throw new ApiMessageError(code, { status: response.status });
  }
  return commit.extend({ authorized: z.literal(false) }).parse(message.data);
}
export const reviewWorkflowStart = (input: StartAuthorizationInput, signal?: AbortSignal) =>
  apiMessagePostWithErrorEnvelope(workflowStartReviewEndpoint, startInput.parse(input), signal ? { signal } : {}).then(
    value => startReview.parse(value)
  );
