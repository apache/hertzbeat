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

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { applyRegistration, previewRegistration } from '../api/entity-registration-api';
import {
  isRegistrationComplete,
  outcomeFor,
  registrationRowKey,
  type EntityRegistrationView,
  type RegistrationDialogView,
  type RegistrationEntry,
  type RegistrationResult,
  type RegistrationScope
} from '../model/entity-registration-model';
import { entityRegistrationQueryKeys } from '../model/entity-registration-query';
import {
  registrationContext,
  registrationKeys,
  useRegistrationReview,
  type RegistrationSession,
  type SessionOutcomes
} from './use-registration-session';

export function useEntityRegistration({
  scope,
  workspaceId,
  timeZone,
  canWrite,
  onApplied
}: {
  scope: RegistrationScope | undefined;
  workspaceId: string;
  timeZone: string;
  canWrite: boolean;
  onApplied: () => void;
}): EntityRegistrationView | undefined {
  const [session, setSession] = useState<RegistrationSession>();
  const context = registrationContext(scope, workspaceId, session, canWrite);
  const preview = useRegistrationPreview(context.open, context.keys, context.scope);
  const apply = useRegistrationApply(context.open, context.keys, context.session, onApplied);
  const reviewState = useRegistrationReview(context.session, preview.rows, apply.outcomes);
  useRetireRegistration(session, workspaceId, canWrite, () => setSession(undefined));
  if (!canWrite || !scope) return undefined;
  const view: EntityRegistrationView = {
    open: () => setSession({ scope: { ...scope }, timeZone, workspaceId })
  };
  if (!context.session || !context.keys) return view;
  return {
    ...view,
    dialog: registrationDialog({
      session: context.session,
      preview,
      apply,
      reviewState,
      close: () => setSession(undefined)
    })
  };
}

function useRegistrationPreview(
  open: boolean,
  keys: ReturnType<typeof registrationKeys> | undefined,
  scope?: RegistrationScope
) {
  const query = useQuery({
    queryKey: keys?.preview ?? entityRegistrationQueryKeys.preview('', disabledScope),
    queryFn: ({ signal }) => previewRegistration(scope!, signal),
    enabled: open && Boolean(scope),
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    gcTime: 0
  });
  return {
    rows: query.data ?? [],
    pending: query.isPending,
    fetching: query.isFetching,
    error: query.isError
  };
}

function useRegistrationApply(
  open: boolean,
  keys: ReturnType<typeof registrationKeys> | undefined,
  session: RegistrationSession | undefined,
  onApplied: () => void
) {
  const client = useQueryClient();
  const [stored, setStored] = useState<SessionOutcomes>();
  const active = useRef({ session, open, onApplied });
  useEffect(() => {
    active.current = { session, open, onApplied };
  }, [session, open, onApplied]);
  const outcomes = stored && stored.session === session ? stored.values : emptyOutcomes;
  const mutation = useMutation({
    mutationKey: keys?.apply ?? entityRegistrationQueryKeys.apply('', disabledScope),
    mutationFn: ({ entries, session: owner }: { entries: RegistrationEntry[]; session: RegistrationSession }) =>
      applyRegistration(owner.scope, entries),
    onSuccess: (results, { session: owner }) => {
      if (active.current.session === owner) {
        setStored(previous => ({
          session: owner,
          values: new Map([
            ...(previous?.session === owner ? previous.values : emptyOutcomes),
            ...results.map(row => [registrationRowKey(row.service), row] as const)
          ])
        }));
      }
      void client.invalidateQueries({ queryKey: entityRegistrationQueryKeys.lists() });
      if (active.current.session === owner && active.current.open) active.current.onApplied();
    }
  });
  const belongsToSession = session !== undefined && mutation.variables?.session === session;
  return {
    outcomes,
    pending: belongsToSession && mutation.isPending,
    error: belongsToSession && mutation.isError,
    run: (entries: RegistrationEntry[]) => {
      if (open && session) mutation.mutate({ entries, session });
    }
  };
}

function registrationDialog({
  session,
  preview,
  apply,
  reviewState,
  close
}: {
  session: RegistrationSession;
  preview: ReturnType<typeof useRegistrationPreview>;
  apply: ReturnType<typeof useRegistrationApply>;
  reviewState: ReturnType<typeof useRegistrationReview>;
  close: () => void;
}): RegistrationDialogView {
  const submit = () => {
    const entries = reviewState.confirmed ?? reviewState.review.liveSelection;
    const remaining = entries.filter(row => !isRegistrationComplete(outcomeFor(apply.outcomes, row)?.status));
    if (!remaining.length || preview.fetching) return;
    reviewState.setConfirmed(entries);
    apply.run(remaining);
  };
  return {
    scope: session.scope,
    timeZone: session.timeZone,
    rows: preview.rows,
    previewPending: preview.pending,
    previewFetching: preview.fetching,
    previewError: preview.error,
    outcomes: apply.outcomes,
    applyPending: apply.pending,
    applyError: apply.error,
    review: reviewState.review,
    excluded: reviewState.excluded,
    setExcluded: reviewState.setExcluded,
    submit,
    close
  };
}

function useRetireRegistration(
  session: RegistrationSession | undefined,
  workspaceId: string,
  canWrite: boolean,
  retire: () => void
) {
  useEffect(() => {
    if (session && (session.workspaceId !== workspaceId || !canWrite)) retire();
  }, [canWrite, retire, session, workspaceId]);
}

const disabledScope: RegistrationScope = { start: 0, end: 0 };
const emptyOutcomes: ReadonlyMap<string, RegistrationResult> = new Map();
