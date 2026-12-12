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
type DomainDecision = 'ALLOW' | 'DENY';
export type DomainApprovalChoice = 'SESSION_ALLOW' | 'ALWAYS_ALLOW' | 'DENY_RUN' | 'DENY_ALWAYS';
type DomainCapability = 'VERIFIED' | 'UNVERIFIED' | 'HARD_DENY';
export type DomainPending = {
  requestId: string;
  targetId: string;
  origin: string;
  kind: 'DOCUMENT' | 'PRIVATE_RESOURCE';
  navigation: 'TOP' | 'FRAME' | 'POPUP' | 'REDIRECT' | null;
  resourceType: string | null;
  addresses: string[];
  port: number;
  addressSetFingerprint: string;
  executorZone: string;
  eligibility: 'APPROVABLE' | 'HARD_DENY' | 'UNRESOLVED';
  expiresAt: number;
  canPersist: boolean;
};
export type DomainApprovals = {
  status: 'UNSUPPORTED' | 'WAITING' | 'READY' | 'CLOSED';
  capability: DomainCapability;
  code: string;
  expiresAt: number;
  policyRevision: string;
  pending: DomainPending[];
};
export type DomainRules = { revision: number; origins: Record<string, DomainDecision> };
export type DomainRule = { origin: string; decision: DomainDecision };
export type DomainApprovalBinding = { sessionKey: string } & (
  { recordingId: string; clientId: string } | { runId: string; scope: string } | { operatorId: string }
);
export type DomainFailure = {
  kind: 'closed' | 'permission' | 'conflict' | 'expired' | 'unavailable' | 'invalid' | 'blocked';
  code: string;
};
type DomainApprovalKind =
  'inactive' | 'loading' | 'unsupported' | 'waiting' | 'ready' | 'closed' | 'permission' | 'error';
export type DomainApprovalsView = {
  kind: DomainApprovalKind;
  pending: readonly DomainPending[];
  capability: DomainCapability | undefined;
  busyRequestId: string | undefined;
  retryNavigation: boolean;
  error: DomainFailure | undefined;
  decide: (requestId: string, choice: DomainApprovalChoice) => Promise<void>;
  refresh: () => void;
};
export type DomainRuleEditor = DomainRule & { revision: number; existing: boolean };
export type DomainRulesView = {
  kind: 'loading' | 'permission' | 'error' | 'empty' | 'ready';
  rows: DomainRule[];
  busy: boolean;
  refreshing: boolean;
  canRefresh: boolean;
  editor: DomainRuleEditor | undefined;
  error: DomainFailure | undefined;
  open: (rule?: DomainRule) => void;
  close: () => void;
  save: (rule: DomainRule) => Promise<void>;
  remove: (origin: string) => Promise<void>;
  refresh: () => void;
};

export const domainPolicyCollector = 'main-default-collector';
export const domainPolicyPollMs = 2000;

export function canDecideDomain(
  approval: DomainApprovals,
  pending: DomainPending,
  now: number,
  choice: DomainApprovalChoice = 'SESSION_ALLOW'
) {
  return (
    approval.status === 'READY' &&
    approval.capability === 'VERIFIED' &&
    approval.expiresAt > now &&
    pending.expiresAt > now &&
    (pending.eligibility === 'APPROVABLE' || choice === 'DENY_RUN' || choice === 'DENY_ALWAYS') &&
    (!['ALWAYS_ALLOW', 'DENY_ALWAYS'].includes(choice) || pending.canPersist)
  );
}

export function visibleDomainPending(
  approval: DomainApprovals,
  now: number,
  consumed: ReadonlySet<string> = new Set()
) {
  if (approval.status !== 'READY' || approval.capability !== 'VERIFIED' || approval.expiresAt <= now) return [];
  const rows = new Map<string, DomainPending>();
  for (const item of approval.pending.slice(0, 32)) {
    if (item.expiresAt <= now || consumed.has(item.requestId)) continue;
    const key = JSON.stringify([
      item.targetId,
      item.origin,
      item.port,
      item.kind,
      item.addressSetFingerprint,
      item.executorZone
    ]);
    const previous = rows.get(key);
    if (!previous) rows.set(key, item);
    else rows.set(key, mergePendingEvidence(previous, item));
  }
  return [...rows.values()];
}
function mergePendingEvidence(previous: DomainPending, item: DomainPending): DomainPending {
  const priority = { APPROVABLE: 0, UNRESOLVED: 1, HARD_DENY: 2 };
  const selected =
    priority[item.eligibility] > priority[previous.eligibility] ||
    (item.expiresAt < previous.expiresAt && item.eligibility === previous.eligibility)
      ? item
      : previous;
  return {
    ...selected,
    expiresAt: Math.min(previous.expiresAt, item.expiresAt),
    canPersist: previous.canPersist && item.canPersist
  };
}

export function canonicalDomainOrigin(input: string): string | undefined {
  const value = input.trim();
  if (!/^https?:\/\/[^/?#]+\/?$/i.test(value) || /[%\\@\s]/.test(value)) return undefined;
  try {
    const url = new URL(value);
    const authority = value.replace(/^https?:\/\//i, '').replace(/\/$/, '');
    const host = authority.startsWith('[') ? authority.slice(0, authority.indexOf(']') + 1) : authority.split(':')[0];
    if (ambiguousNumericOriginHost(host ?? '') || !originFieldsSafe(url)) return undefined;
    const permissionHost = url.hostname.replace(/\.$/, '');
    return `${url.protocol}//${permissionHost}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`;
  } catch {
    return undefined;
  }
}

function ambiguousNumericOriginHost(host: string) {
  const value = host.replace(/\.$/, '');
  if (!/(?:^|\.)(?:[0-9]+|0x[0-9a-f]*)$/i.test(value)) return false;
  const parts = value.split('.');
  return parts.length !== 4 || !parts.every(part => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255);
}
function originFieldsSafe(url: URL) {
  return (
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    url.pathname === '/' &&
    validOriginHostname(url.hostname) &&
    (url.port === '' || Number(url.port) > 0)
  );
}

function validOriginHostname(host: string) {
  if (host.startsWith('[')) return !host.startsWith('[::ffff:');
  const value = host.replace(/\.$/, '');
  return (
    value.length <= 253 &&
    value.split('.').every(label => label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))
  );
}

export function isCanonicalDomainOrigin(value: string) {
  if (!/^https?:\/\/(?:\[[0-9a-f:]+\]|[a-z0-9.-]+):[1-9][0-9]{0,4}$/.test(value)) return false;
  const canonical = canonicalDomainOrigin(value);
  if (!canonical) return false;
  if (!value.includes('[')) return canonical === value;
  const port = value.slice(value.lastIndexOf(':') + 1);
  return String(Number(port)) === port && Number(port) <= 65535;
}

export function domainRuleRows(rules: DomainRules): DomainRule[] {
  return Object.entries(rules.origins)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([origin, decision]) => ({ origin, decision }));
}

export function domainFailureKey(failure: DomainFailure) {
  if (failure.code === 'BROWSER_TARGET_WEBSOCKET_UNSUPPORTED') return 'browserDomain.errors.websocket';
  return `browserDomain.errors.${failure.kind}`;
}
