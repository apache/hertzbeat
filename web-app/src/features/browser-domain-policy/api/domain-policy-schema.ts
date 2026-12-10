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
import { isCanonicalDomainOrigin } from '../model/domain-policy';
import type { DomainApprovals, DomainRules } from '../model/domain-policy';

const domainDecisionSchema = z.enum(['ALLOW', 'DENY']);
const domainOriginSchema = z.string().max(1024).refine(isCanonicalDomainOrigin);
export const domainIdentitySchema = z.string().uuid();
export const domainEpochMillisSchema = z.number().int().positive().max(8640000000000000);
const epochMillis = domainEpochMillisSchema;
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const domainPolicyRevisionSchema = z.string().regex(/^(0|[1-9][0-9]{0,18})$/);
const fixedCode = z.string().regex(/^BROWSER_(?:DOMAIN|TARGET)_[A-Z_0-9]{1,64}$/);
export const domainPendingSchema = z
  .object({
    requestId: domainIdentitySchema,
    targetId: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^\p{Cc}]+$/u),
    origin: domainOriginSchema,
    kind: z.enum(['DOCUMENT', 'PRIVATE_RESOURCE']),
    navigation: z.enum(['TOP', 'FRAME', 'POPUP', 'REDIRECT']).nullable(),
    resourceType: z
      .string()
      .min(1)
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/)
      .nullable(),
    addresses: z.array(z.union([z.ipv4(), z.ipv6()])).max(64),
    port: z.number().int().min(1).max(65535),
    addressSetFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    executorZone: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9._:-]+$/),
    eligibility: z.enum(['APPROVABLE', 'HARD_DENY', 'UNRESOLVED']),
    expiresAt: epochMillis,
    canPersist: z.boolean()
  })
  .strict();
const domainPendingEvidenceSchema = domainPendingSchema.refine(
  value =>
    Number(value.origin.slice(value.origin.lastIndexOf(':') + 1)) === value.port &&
    new Set(value.addresses).size === value.addresses.length &&
    (value.eligibility !== 'APPROVABLE' || value.addresses.length > 0)
);

export const domainApprovalsSchema = z
  .object({
    status: z.enum(['UNSUPPORTED', 'WAITING', 'READY', 'CLOSED']),
    capability: z.enum(['UNVERIFIED', 'HARD_DENY', 'VERIFIED']),
    code: fixedCode,
    expiresAt: epochMillis,
    policyRevision: domainPolicyRevisionSchema,
    pending: z.array(domainPendingEvidenceSchema).max(32)
  })
  .strict()
  .refine(value => {
    if (
      new Set(value.pending.map(item => item.requestId)).size !== value.pending.length ||
      value.pending.some(item => item.expiresAt > value.expiresAt)
    )
      return false;
    if (value.status === 'UNSUPPORTED') return value.capability !== 'VERIFIED';
    if (value.status === 'CLOSED') return value.pending.length === 0;
    return value.capability === 'VERIFIED';
  }) satisfies z.ZodType<DomainApprovals>;

export const domainRulesSchema = z
  .object({
    revision,
    origins: z.record(domainOriginSchema, domainDecisionSchema).refine(value => Object.keys(value).length <= 128)
  })
  .strict() satisfies z.ZodType<DomainRules>;
const domainApprovalChoiceSchema = z.enum(['SESSION_ALLOW', 'ALWAYS_ALLOW', 'DENY_RUN', 'DENY_ALWAYS']);
export const domainDecisionReplySchema = z
  .object({
    outcome: z.enum(['ALLOW', 'DENY', 'PENDING']),
    code: fixedCode,
    policyRevision: domainPolicyRevisionSchema,
    authorizationState: z.enum(['APPLIED', 'SYNCED', 'STALE', 'CLOSED'])
  })
  .strict();
export const domainChoiceWriteSchema = z
  .object({ choice: domainApprovalChoiceSchema, expectedPolicyRevision: domainPolicyRevisionSchema })
  .strict();
export const domainRuleWriteSchema = z
  .object({
    origin: domainOriginSchema,
    decision: domainDecisionSchema,
    expectedRevision: revision
  })
  .strict();
export const domainRuleDeleteSchema = domainRuleWriteSchema.omit({ decision: true });
