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
import { apiFetch } from '@/core/http/http-client';
import { domainPolicyCollector } from '../model/domain-policy';
import type { DomainApprovalBinding, DomainApprovalChoice, DomainFailure, DomainRule } from '../model/domain-policy';
import {
  domainApprovalsSchema,
  domainDecisionReplySchema,
  domainIdentitySchema,
  domainRulesSchema,
  domainRuleWriteSchema,
  domainRuleDeleteSchema,
  domainChoiceWriteSchema
} from './domain-policy-schema';

const domainRulesEndpoint = `/api/browser-domain-policies/${domainPolicyCollector}/rules`;
function domainApprovalEndpoint(binding: DomainApprovalBinding) {
  const id = approvalIdentity(binding);
  if (!domainIdentitySchema.safeParse(id).success) throw new DomainPolicyError('BROWSER_DOMAIN_REQUEST_INVALID');
  if ('recordingId' in binding) return `/api/browser-domain-approvals/recordings/${id}`;
  if ('operatorId' in binding) return `/api/browser-domain-approvals/sessions/${id}`;
  if (!/^[A-Za-z0-9._:/-]{1,256}$/.test(binding.scope)) throw new DomainPolicyError('BROWSER_DOMAIN_BINDING_INVALID');
  return `/api/browser-domain-approvals/runs/${id}/scopes/${encodeURIComponent(binding.scope)}`;
}

function approvalIdentity(binding: DomainApprovalBinding) {
  if ('recordingId' in binding) return binding.recordingId;
  if ('runId' in binding) return binding.runId;
  return binding.operatorId;
}

const envelope = z
  .object({
    code: z.number().int(),
    msg: z.string().nullish(),
    data: z.unknown().optional()
  })
  .strict();
export class DomainPolicyError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number
  ) {
    super(code);
    this.name = 'DomainPolicyError';
  }
}
export function domainPolicyFailure(error: unknown): DomainFailure {
  if (!(error instanceof DomainPolicyError)) return { kind: 'unavailable', code: 'BROWSER_DOMAIN_REQUEST_FAILED' };
  if (error.status === 401 || error.status === 403) return { kind: 'permission', code: error.code };
  if (/^BROWSER_(?:DOMAIN|TARGET)_INTENT_(?:EXPIRED|STALE)$/.test(error.code))
    return { kind: 'expired', code: error.code };
  if (error.status === 410) return { kind: 'closed', code: error.code };
  if (error.code === 'BROWSER_DOMAIN_RESPONSE_INVALID') return { kind: 'unavailable', code: error.code };
  if (/POLICY_CONFLICT|REVIEW_STALE|REALM_CHANGED/.test(error.code)) return { kind: 'conflict', code: error.code };
  if (/PENDING_INVALID|EXPIRED/.test(error.code)) return { kind: 'expired', code: error.code };
  if (
    /NETWORK_DENY|PERMANENT_DENY|EGRESS_UNVERIFIED|HARD_DENY|DNS_UNRESOLVED|AUTHORIZATION_REQUIRED|WEBSOCKET_UNSUPPORTED/.test(
      error.code
    )
  )
    return { kind: 'blocked', code: error.code };
  return {
    kind: error.code.endsWith('_INVALID') ? 'invalid' : 'unavailable',
    code: error.code
  };
}

export const loadDomainApprovals = (binding: DomainApprovalBinding, signal?: AbortSignal) =>
  domainPolicyRequest(`${domainApprovalEndpoint(binding)}/pending`, domainApprovalsSchema, {
    ...(signal ? { signal } : {}),
    headers: approvalHeaders(binding)
  });
export const decideDomainApproval = (
  binding: DomainApprovalBinding,
  requestId: string,
  choice: DomainApprovalChoice,
  expectedPolicyRevision: string
) => {
  if (!domainIdentitySchema.safeParse(requestId).success) throw new DomainPolicyError('BROWSER_DOMAIN_PENDING_INVALID');
  return domainPolicyRequest(`${domainApprovalEndpoint(binding)}/decisions/${requestId}`, domainDecisionReplySchema, {
    method: 'POST',
    headers: approvalHeaders(binding),
    body: JSON.stringify(decode(domainChoiceWriteSchema, { choice, expectedPolicyRevision }))
  });
};
export const loadDomainRules = (signal?: AbortSignal) =>
  domainPolicyRequest(domainRulesEndpoint, domainRulesSchema, signal ? { signal } : {});
export const saveDomainRule = (rule: DomainRule, expectedRevision: number) =>
  domainPolicyRequest(
    domainRulesEndpoint,
    domainRulesSchema,
    json('PUT', decode(domainRuleWriteSchema, { ...rule, expectedRevision }))
  );
export const deleteDomainRule = (origin: string, expectedRevision: number) =>
  domainPolicyRequest(
    domainRulesEndpoint,
    domainRulesSchema,
    json('DELETE', decode(domainRuleDeleteSchema, { origin, expectedRevision }))
  );

function approvalHeaders(binding: DomainApprovalBinding) {
  if (!('clientId' in binding)) return {};
  if (!domainIdentitySchema.safeParse(binding.clientId).success)
    throw new DomainPolicyError('BROWSER_DOMAIN_BINDING_INVALID');
  return { 'X-HertzBeat-Recording-Client': binding.clientId };
}
function json(method: string, value: unknown): RequestInit {
  return { method, body: JSON.stringify(value) };
}
function decode<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new DomainPolicyError('BROWSER_DOMAIN_RESPONSE_INVALID');
  return parsed.data;
}
export async function domainPolicyRequest<T>(path: string, schema: z.ZodType<T>, input: RequestInit = {}): Promise<T> {
  const headers = new Headers(input.headers);
  headers.set('Accept', 'application/json');
  if (input.body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await apiFetch(path, {
    ...input,
    headers,
    cache: 'no-store'
  });
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new DomainPolicyError('BROWSER_DOMAIN_RESPONSE_INVALID', response.status);
  }
  const message = envelope.safeParse(value);
  if (!message.success) throw new DomainPolicyError('BROWSER_DOMAIN_RESPONSE_INVALID', response.status);
  if (!response.ok || message.data.code !== 0) {
    const code = /^BROWSER_(?:DOMAIN|TARGET)_[A-Z_0-9]{1,64}$/.test(message.data.msg ?? '')
      ? message.data.msg!
      : 'BROWSER_DOMAIN_REQUEST_FAILED';
    throw new DomainPolicyError(code, response.status);
  }
  return decode(schema, message.data.data);
}
