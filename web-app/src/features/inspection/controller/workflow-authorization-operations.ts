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
import {
  commitWorkflowAuthorization,
  revokeWorkflowAuthorization,
  reviewWorkflowAuthorization,
  reviewWorkflowStart
} from '../api/workflow-authorization-api';
import {
  canRevokeFutureEntry,
  futureChoicesComplete,
  workflowAuthorizationErrorKey
} from '../model/workflow-authorization';
import type { FutureAuthorizationReview } from '../model/workflow-authorization';
import type { WorkflowDraft } from '../model/workflow-contract';
import type { AuthorizationTicket, AuthorizationPorts } from './workflow-authorization-owner';

export async function loadAuthorizationReview(ticket: AuthorizationTicket, ports: AuthorizationPorts) {
  if (!ports.current(ticket) || ticket.phase !== 'review') return;
  ticket.phase = 'loading';
  ticket.error = undefined;
  if (ticket.kind === 'future') ports.publish(ticket);
  try {
    if (ticket.kind === 'future') {
      const review = await reviewWorkflowAuthorization(ticket.draft, ticket.sourceRecordingId, ticket.abort.signal);
      if (!ports.current(ticket)) return;
      validateFutureReview(review, ticket.draft);
      if (review.entries.length === 0) {
        ports.finish(ticket, true);
        return;
      }
      ticket.review = review;
      ticket.choices = {};
      ticket.attempt = undefined;
    } else {
      const review = await reviewWorkflowStart(ticket.input, ticket.abort.signal);
      if (!ports.current(ticket)) return;
      if (review.expiresAt <= Date.now()) throw new Error('BROWSER_TARGET_REVIEW_STALE');
      ticket.review = review;
      if (review.roots.length <= 1) {
        ports.finish(ticket, review.reviewId);
        return;
      }
    }
    ticket.phase = 'review';
    ports.publish(ticket);
  } catch (error) {
    if (!ports.current(ticket)) return;
    ticket.phase = 'review';
    ticket.error = workflowAuthorizationErrorKey(error);
    ports.publish(ticket);
  }
}

function validateFutureReview(review: FutureAuthorizationReview, draft: WorkflowDraft) {
  if (review.draftVersion !== draft.draftVersion || review.expiresAt <= Date.now())
    throw new Error('BROWSER_TARGET_REVIEW_STALE');
}

export async function submitAuthorizationReview(ticket: AuthorizationTicket, ports: AuthorizationPorts) {
  if (!ports.current(ticket) || ticket.phase !== 'review' || !ticket.review || ticket.review.expiresAt <= Date.now())
    return;
  if (ticket.kind === 'start') {
    ports.finish(ticket, ticket.review.reviewId);
    return;
  }
  if (!futureChoicesComplete(ticket.review, ticket.choices)) return;
  ticket.attempt ??= {
    id: crypto.randomUUID(),
    decisions: Object.entries(ticket.choices).map(([requestId, choice]) => ({ requestId, choice }))
  };
  ticket.phase = 'saving';
  ticket.error = undefined;
  ports.publish(ticket);
  try {
    const receipt = await commitWorkflowAuthorization(
      ticket.draft.id,
      ticket.review,
      ticket.attempt.id,
      ticket.attempt.decisions,
      ticket.abort.signal
    );
    if (ports.current(ticket)) ports.finish(ticket, receipt.authorized);
  } catch (error) {
    if (!ports.current(ticket)) return;
    ticket.phase = 'review';
    ticket.error = workflowAuthorizationErrorKey(error);
    ports.publish(ticket);
  }
}

export async function revokeAuthorizationDecision(
  ticket: AuthorizationTicket,
  requestId: string,
  ports: AuthorizationPorts
) {
  if (
    !ports.current(ticket) ||
    ticket.kind !== 'future' ||
    ticket.phase !== 'review' ||
    ticket.attempt ||
    !ticket.review ||
    ticket.review.expiresAt <= Date.now()
  )
    return;
  const entry = ticket.review.entries.find(value => value.requestId === requestId);
  if (!entry || !canRevokeFutureEntry(entry)) return;
  const revision = ticket.review.policyRevision;
  ticket.phase = 'saving';
  ticket.error = undefined;
  ports.publish(ticket);
  try {
    await revokeWorkflowAuthorization(ticket.draft.id, entry.requestId, revision, ticket.abort.signal);
    if (!ports.current(ticket)) return;
    ticket.review = undefined;
    ticket.choices = {};
    ticket.phase = 'review';
    await loadAuthorizationReview(ticket, ports);
  } catch (error) {
    if (!ports.current(ticket)) return;
    // An uncertain deletion must be reconciled by reading, never by another policy write.
    ticket.review = undefined;
    ticket.choices = {};
    ticket.phase = 'review';
    ticket.error = workflowAuthorizationErrorKey(error);
    ports.publish(ticket);
  }
}
