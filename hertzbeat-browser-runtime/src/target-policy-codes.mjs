/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
export const targetPolicyFailures = Object.freeze(['BROWSER_TARGET_AUTHORIZATION_REQUIRED', 'BROWSER_TARGET_HARD_DENY',
  'BROWSER_TARGET_DNS_UNRESOLVED', 'BROWSER_TARGET_LIMIT', 'BROWSER_TARGET_WEBSOCKET_UNSUPPORTED',
  'BROWSER_TARGET_POLICY_CONFLICT', 'BROWSER_TARGET_REALM_CHANGED']);

const targetFailureByPolicyCode = new Map([
  ['DOMAIN_TARGET_FORBIDDEN', 'BROWSER_TARGET_HARD_DENY'],
  ['DOMAIN_TARGET_UNRESOLVED', 'BROWSER_TARGET_DNS_UNRESOLVED'],
  ['DOMAIN_REALM_CHANGED', 'BROWSER_TARGET_REALM_CHANGED'],
  ['DOMAIN_APPROVAL_REQUIRED', 'BROWSER_TARGET_AUTHORIZATION_REQUIRED'],
]);
const domainReplyErrors = new Set(['DOMAIN_UNVERIFIED', 'DOMAIN_INVALID', 'DOMAIN_STALE', 'DOMAIN_EXPIRED',
  'DOMAIN_CLOSED', 'DOMAIN_APPLY_FAILED', 'DOMAIN_UNSUPPORTED_CONTINUATION']);

export function targetPolicyFailure(code) {
  return targetPolicyFailures.includes(code) ? code : targetFailureByPolicyCode.get(code);
}

// BrowserDomainReply accepts only fixed codes on the private decision channel.
export function domainReplyError(code) {
  return domainReplyErrors.has(code) ? code : targetPolicyFailure(code) ?? 'DOMAIN_INVALID';
}
