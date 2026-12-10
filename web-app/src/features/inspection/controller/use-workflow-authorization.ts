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
import { useLayoutEffect, useMemo, useState, useEffect } from 'react';
import { useSession } from '@/core/auth/session-context';
import type { WorkflowDraft } from '../model/workflow-contract';
import { canChooseFutureEntry, futureChoicesComplete } from '../model/workflow-authorization';
import type {
  FutureAuthorizationChoice,
  StartAuthorizationInput,
  WorkflowAuthorizationState,
  WorkflowAuthorizationView
} from '../model/workflow-authorization';
import {
  loadAuthorizationReview,
  submitAuthorizationReview,
  revokeAuthorizationDecision
} from './workflow-authorization-operations';
import {
  authorizationSnapshot,
  closedAuthorizationState,
  futureAuthorizationTicket,
  startAuthorizationTicket,
  WorkflowAuthorizationOwner,
  settleAuthorizationTicket,
  type AuthorizationPorts,
  type AuthorizationTicket
} from './workflow-authorization-owner';

export function useWorkflowAuthorization(sourceRecordingId: () => string | undefined) {
  const { session, loading } = useSession();
  const identity = JSON.stringify([session, loading]);
  const scope = useMemo(() => ({ identity }), [identity]);
  const [owner] = useState(() => new WorkflowAuthorizationOwner());
  const [state, setState] = useState<{
    scope: object;
    ticket: AuthorizationTicket | undefined;
    value: WorkflowAuthorizationState;
  }>();
  useLayoutEffect(() => {
    owner.enter(scope);
    return () => owner.leave(scope);
  }, [owner, scope]);
  const ports = authorizationPorts(owner, scope, setState);
  const canUse = !loading && session?.authenticated === true && session.roles.includes('ADMIN');
  const begin = (ticket: AuthorizationTicket) => {
    if (owner.capture(ticket, scope, canUse)) void loadAuthorizationReview(ticket, ports);
  };
  const future = (draft: WorkflowDraft) =>
    new Promise<boolean>(resolve => begin(futureAuthorizationTicket(scope, draft, sourceRecordingId(), resolve)));
  const start = (input: StartAuthorizationInput) =>
    new Promise<string | undefined>(resolve => begin(startAuthorizationTicket(scope, input, resolve)));
  const scoped = state?.scope === scope ? state : undefined;
  const visible = scoped ? scoped.value : closedAuthorizationState;
  const now = useAuthorizationClock(visible.kind !== 'closed');
  const view = authorizationView(visible, scoped?.ticket, () => owner.active(), ports, now);
  return { future, start, view, isCurrent: () => canUse && owner.currentScope(scope) };
}

function authorizationPorts(
  owner: WorkflowAuthorizationOwner,
  scope: object,
  changed: (value: {
    scope: object;
    ticket: AuthorizationTicket | undefined;
    value: WorkflowAuthorizationState;
  }) => void
): AuthorizationPorts {
  const current = (ticket: AuthorizationTicket) => owner.current(ticket, scope);
  return {
    current,
    publish: ticket => {
      if (current(ticket)) changed({ scope: ticket.scope, ticket, value: authorizationSnapshot(ticket) });
    },
    finish: (ticket, value) => {
      if (!current(ticket)) return;
      owner.release(ticket);
      changed({ scope: ticket.scope, ticket: undefined, value: closedAuthorizationState });
      settleAuthorizationTicket(ticket, value);
    }
  };
}
function authorizationView(
  state: WorkflowAuthorizationState,
  expected: AuthorizationTicket | undefined,
  getActive: () => AuthorizationTicket | undefined,
  ports: AuthorizationPorts,
  now: number
): WorkflowAuthorizationView {
  const review = state.future ?? state.start;
  const canSubmit =
    !state.loading &&
    !state.busy &&
    Boolean(review && review.expiresAt > now) &&
    (!state.future || futureChoicesComplete(state.future, state.choices));
  return {
    ...state,
    canSubmit,
    expired: Boolean(review && review.expiresAt <= now),
    cancel: () => {
      const ticket = getActive();
      if (ticket === expected && ticket?.phase !== 'saving' && ticket) ports.finish(ticket);
    },
    refresh: async () => {
      const ticket = getActive();
      if (ticket === expected && ticket?.review === review && ticket) await loadAuthorizationReview(ticket, ports);
    },
    submit: async () => {
      const ticket = getActive();
      if (ticket === expected && ticket?.review === review && ticket) await submitAuthorizationReview(ticket, ports);
    },
    revoke: async (requestId: string) => {
      const ticket = getActive();
      if (ticket === expected && ticket?.review === review && ticket)
        await revokeAuthorizationDecision(ticket, requestId, ports);
    },
    select: (requestId: string, choice: FutureAuthorizationChoice) => {
      const ticket = getActive();
      if (
        !ticket ||
        ticket !== expected ||
        ticket.review !== review ||
        ticket.kind !== 'future' ||
        !ports.current(ticket) ||
        ticket.phase !== 'review' ||
        ticket.attempt ||
        !ticket.review
      )
        return;
      const entry = ticket.review.entries.find(value => value.requestId === requestId);
      if (!entry || ticket.review.expiresAt <= Date.now() || !canChooseFutureEntry(entry)) return;
      ticket.choices = { ...ticket.choices, [requestId]: choice };
      ports.publish(ticket);
    }
  };
}
function useAuthorizationClock(active: boolean) {
  const [now, changed] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => changed(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
