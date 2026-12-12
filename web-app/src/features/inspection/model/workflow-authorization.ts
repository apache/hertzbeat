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
import type { DomainPending } from '@/features/browser-domain-policy';
import type { WorkflowDraft } from './workflow-contract';

export type FutureAuthorizationChoice = 'ALWAYS_ALLOW' | 'DENY_ALWAYS';
export type FutureAuthorizationEntry = Omit<DomainPending, 'kind'> & {
  kind: 'DOCUMENT' | 'PRIVATE_RESOURCE' | 'PUBLIC_RESOURCE';
  authorization: 'APPROVED' | 'DENIED' | 'REVIEW_REQUIRED' | 'AUTO_PUBLIC';
};
export type FutureAuthorizationReview = {
  reviewId: string;
  draftVersion: number;
  snapshotHash: string;
  policyRevision: string;
  expiresAt: number;
  entries: FutureAuthorizationEntry[];
};
export type StartAuthorizationInput = {
  workflowId: string | null;
  expectedDraftVersion: number;
  definitionJson: string;
  inputsJson: string;
};
export type StartAuthorizationReview = {
  reviewId: string;
  snapshotHash: string;
  expiresAt: number;
  roots: { targetId: string; origin: string; executorZone: string }[];
};
export type WorkflowAuthorizationGate = {
  future: (draft: WorkflowDraft) => Promise<boolean>;
  start: (input: StartAuthorizationInput) => Promise<string | undefined>;
  isCurrent: () => boolean;
};
export type WorkflowAuthorizationState = {
  kind: 'closed' | 'future' | 'start';
  loading: boolean;
  busy: boolean;
  error: string | undefined;
  future: FutureAuthorizationReview | undefined;
  start: StartAuthorizationReview | undefined;
  choices: Readonly<Record<string, FutureAuthorizationChoice>>;
  locked: boolean;
};
export type WorkflowAuthorizationView = WorkflowAuthorizationState & {
  canSubmit: boolean;
  expired: boolean;
  cancel: () => void;
  refresh: () => Promise<void>;
  submit: () => Promise<void>;
  select: (requestId: string, choice: FutureAuthorizationChoice) => void;
  revoke: (requestId: string) => Promise<void>;
};

export function futureChoicesComplete(
  review: FutureAuthorizationReview,
  choices: Readonly<Record<string, FutureAuthorizationChoice>>
) {
  return review.entries.every(
    entry =>
      entry.authorization !== 'REVIEW_REQUIRED' ||
      entry.kind === 'PUBLIC_RESOURCE' ||
      entry.eligibility !== 'APPROVABLE' ||
      !entry.canPersist ||
      Boolean(choices[entry.requestId])
  );
}
export function canChooseFutureEntry(entry: FutureAuthorizationEntry) {
  return entry.kind !== 'PUBLIC_RESOURCE' && entry.eligibility === 'APPROVABLE' && entry.canPersist;
}
export function canRevokeFutureEntry(entry: FutureAuthorizationEntry) {
  return entry.kind !== 'PUBLIC_RESOURCE' && entry.canPersist && ['APPROVED', 'DENIED'].includes(entry.authorization);
}
export function workflowAuthorizationErrorKey(error: unknown) {
  const code = error instanceof Error ? error.message : '';
  if (/POLICY_CONFLICT|REVIEW_STALE/.test(code)) return 'inspection.authorization.stale';
  if (code === 'BROWSER_TARGET_REALM_CHANGED') return 'inspection.authorization.realmChanged';
  if (code === 'BROWSER_TARGET_HARD_DENY') return 'inspection.authorization.hardDenied';
  if (code === 'BROWSER_TARGET_DNS_UNRESOLVED') return 'inspection.authorization.unresolved';
  if (code === 'BROWSER_TARGET_AUTHORIZATION_REQUIRED') return 'inspection.authorization.required';
  if (
    [
      'BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED',
      'BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE',
      'BROWSER_TARGET_RECORDING_REALM_AMBIGUOUS',
      'BROWSER_TARGET_RECORDING_RESTART_PROVENANCE_REQUIRED'
    ].includes(code)
  )
    return `inspection.execution.error.${code}`;
  if (code === 'BROWSER_TARGET_WEBSOCKET_UNSUPPORTED')
    return 'inspection.execution.error.BROWSER_TARGET_WEBSOCKET_UNSUPPORTED';
  if (/^BROWSER_TARGET_[A-Z_]*SOURCE_REQUIRED$/.test(code)) return 'inspection.authorization.sourceRequired';
  return 'inspection.authorization.unavailable';
}

export function workflowAuthorizationSource(state: unknown) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return undefined;
  const value = (state as Record<string, unknown>).authorizationSourceRecordingId;
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) ? value : undefined;
}
