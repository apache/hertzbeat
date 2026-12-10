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
import type {
  FutureAuthorizationChoice,
  FutureAuthorizationReview,
  StartAuthorizationInput,
  StartAuthorizationReview,
  WorkflowAuthorizationState
} from '../model/workflow-authorization';
import type { WorkflowDraft } from '../model/workflow-contract';

type SharedTicket = {
  scope: object;
  abort: AbortController;
  phase: 'loading' | 'review' | 'saving';
  error: string | undefined;
};
export type AuthorizationTicket = SharedTicket &
  (
    | {
        kind: 'future';
        draft: WorkflowDraft;
        sourceRecordingId: string | null;
        review: FutureAuthorizationReview | undefined;
        choices: Record<string, FutureAuthorizationChoice>;
        attempt: { id: string; decisions: { requestId: string; choice: FutureAuthorizationChoice }[] } | undefined;
        resolve: (value: boolean) => void;
      }
    | {
        kind: 'start';
        input: StartAuthorizationInput;
        review: StartAuthorizationReview | undefined;
        resolve: (value: string | undefined) => void;
      }
  );
export type AuthorizationPorts = {
  current: (ticket: AuthorizationTicket) => boolean;
  publish: (ticket: AuthorizationTicket) => void;
  finish: (ticket: AuthorizationTicket, value?: boolean | string) => void;
};
export function futureAuthorizationTicket(
  scope: object,
  draft: WorkflowDraft,
  sourceRecordingId: string | undefined,
  resolve: (value: boolean) => void
): AuthorizationTicket {
  return {
    kind: 'future',
    scope,
    abort: new AbortController(),
    phase: 'review',
    error: undefined,
    draft: structuredClone(draft),
    sourceRecordingId: sourceRecordingId ?? null,
    review: undefined,
    choices: {},
    attempt: undefined,
    resolve
  };
}
export function startAuthorizationTicket(
  scope: object,
  input: StartAuthorizationInput,
  resolve: (value: string | undefined) => void
): AuthorizationTicket {
  return {
    kind: 'start',
    scope,
    abort: new AbortController(),
    phase: 'review',
    error: undefined,
    input: structuredClone(input),
    review: undefined,
    resolve
  };
}
export const closedAuthorizationState: WorkflowAuthorizationState = {
  kind: 'closed',
  loading: false,
  busy: false,
  error: undefined,
  future: undefined,
  start: undefined,
  choices: {},
  locked: false
};
export function authorizationSnapshot(ticket: AuthorizationTicket): WorkflowAuthorizationState {
  return {
    kind: ticket.kind,
    loading: ticket.phase === 'loading',
    busy: ticket.phase === 'saving',
    error: ticket.error,
    future: ticket.kind === 'future' ? ticket.review : undefined,
    start: ticket.kind === 'start' ? ticket.review : undefined,
    choices: ticket.kind === 'future' ? { ...ticket.choices } : {},
    locked: ticket.kind === 'future' && Boolean(ticket.attempt)
  };
}

/** Owns command continuations and aborts; render state is published separately. */
export class WorkflowAuthorizationOwner {
  #scope: object | undefined;
  #ticket: AuthorizationTicket | undefined;
  enter(scope: object) {
    this.#scope = scope;
  }
  leave(scope: object) {
    if (this.#scope !== scope) return;
    const ticket = this.#ticket;
    this.#scope = undefined;
    this.#ticket = undefined;
    if (ticket) settleAuthorizationTicket(ticket);
  }
  capture(ticket: AuthorizationTicket, scope: object, canUse: boolean) {
    if (!canUse || this.#scope !== scope || this.#ticket) {
      settleAuthorizationTicket(ticket);
      return false;
    }
    this.#ticket = ticket;
    return true;
  }
  current(ticket: AuthorizationTicket, scope: object) {
    return this.#ticket === ticket && this.#scope === scope && ticket.scope === scope;
  }
  currentScope(scope: object) {
    return this.#scope === scope;
  }
  active() {
    return this.#ticket;
  }
  release(ticket: AuthorizationTicket) {
    if (this.#ticket === ticket) this.#ticket = undefined;
  }
}
export function settleAuthorizationTicket(ticket: AuthorizationTicket, value?: boolean | string) {
  ticket.abort.abort();
  if (ticket.kind === 'future') ticket.resolve(value === true);
  else ticket.resolve(typeof value === 'string' ? value : undefined);
}
