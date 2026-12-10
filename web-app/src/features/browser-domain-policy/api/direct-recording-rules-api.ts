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
import { domainPolicyRequest, DomainPolicyError } from './domain-policy-api';
import { domainPolicyRevisionSchema } from './domain-policy-schema';
import { directRecordingOrigin } from '../model/direct-recording-rules';
const origin = z.string().refine(value => directRecordingOrigin(value) === value);
export const directRecordingRulesSchema = z
  .object({
    origin,
    entries: z
      .array(
        z
          .object({
            ruleId: z.string().regex(/^[a-f0-9]{64}$/),
            origin,
            kind: z.literal('DOCUMENT'),
            decision: z.enum(['ALLOW', 'DENY']),
            addresses: z.array(z.string()).max(32),
            executorZone: z.string().min(1).max(256),
            policyRevision: domainPolicyRevisionSchema,
            environmentId: z.string().regex(/^[a-f0-9]{64}$/)
          })
          .strict()
      )
      .max(16384)
  })
  .strict();
const directRecordingReviewEndpoint = '/api/browser-domain-policies/direct-recording/review';
const directRecordingRevokeEndpoint = '/api/browser-domain-policies/direct-recording/revoke';
export const reviewDirectRecordingRules = (value: string, signal?: AbortSignal) =>
  checkedRequest(value, directRecordingReviewEndpoint, directRecordingRulesSchema, {
    method: 'POST',
    body: JSON.stringify({ origin: origin.parse(value) }),
    ...(signal ? { signal } : {})
  });
export const revokeDirectRecordingRule = (value: string, ruleId: string, expectedPolicyRevision: string) =>
  checkedRequest(value, directRecordingRevokeEndpoint, directRecordingRulesSchema, {
    method: 'POST',
    body: JSON.stringify({
      origin: origin.parse(value),
      ruleId: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(ruleId),
      expectedPolicyRevision: domainPolicyRevisionSchema.parse(expectedPolicyRevision)
    })
  });

async function checkedRequest(
  value: string,
  endpoint: string,
  schema: typeof directRecordingRulesSchema,
  input: RequestInit
) {
  const result = await domainPolicyRequest(endpoint, schema, input);
  if (result.origin !== value) throw new DomainPolicyError('BROWSER_DOMAIN_RESPONSE_INVALID');
  return result;
}
