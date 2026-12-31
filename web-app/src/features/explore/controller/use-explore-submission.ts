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

import type { LogAskWindow } from '../model/log-ask';
import { TRACE_OPERATION_EMPTY } from '../model/explore-trace-operation';
import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import { clearedDraftField, draftFieldForQueryKey } from '../model/explore-draft-fields';

import { mergeExploreQuery, type ExploreQuery, type ExploreQueryPatch } from '../model/explore-model';
import {
  buildSubmissionPatch,
  draftFromQuery,
  type ExploreDraftField,
  type ExploreDraftFieldUpdate,
  type ExploreSubmissionDraft,
  type ExploreSubmissionErrors,
  type ExploreSubmissionViewModel
} from '../model/explore-submission-model';
import { changedDraftFields, mergeCommittedFields, useExploreDraftSync, withoutErrors } from './use-explore-draft-sync';

function useSubmissionDraft(query: ExploreQuery) {
  const [draft, setDraft] = useState(() => draftFromQuery(query));
  const currentDraft = useRef(draft);
  const publishDraft = useCallback((next: ExploreSubmissionDraft) => {
    currentDraft.current = next;
    setDraft(next);
  }, []);
  const [errors, setErrors] = useState<ExploreSubmissionErrors>({});
  const sync = useExploreDraftSync(query, currentDraft, publishDraft, setErrors);
  return { draft, currentDraft, publishDraft, errors, setErrors, sync };
}

export function useExploreSubmission(
  query: ExploreQuery,
  onSubmitPatch: (patch: ExploreQueryPatch, proposedWindow?: LogAskWindow) => void
): ExploreSubmissionViewModel {
  const { draft, currentDraft, publishDraft, errors, setErrors, sync } = useSubmissionDraft(query);
  const { criteriaKey } = sync;
  const updateField = (update: ExploreDraftFieldUpdate) => {
    if (!(update.field in draft)) return;
    publishDraft({ ...currentDraft.current, [update.field]: update.value });
    setErrors(current => withoutUpdatedFieldErrors(current, update.field));
  };

  const submit = () => {
    const result = validatedSubmission(currentDraft.current, setErrors);
    if (!result) return;
    const proposedWindow = currentDraft.current.signal === 'logs' ? currentDraft.current.logAskWindow : undefined;
    publishDraft(draftFromQuery(mergeExploreQuery(query, result.patch)));
    setErrors({});
    if (proposedWindow) onSubmitPatch(result.patch, proposedWindow);
    else onSubmitPatch(result.patch);
  };

  const applyLogPatch = (patch: ExploreQueryPatch) => {
    const draft = currentDraft.current;
    const { committedDraft, preserveSearchRef } = sync;
    const committed = committedDraft.current;
    if (query.signal !== 'logs' || draft.signal !== 'logs' || committed.signal !== 'logs') return false;
    const next = draftFromQuery(mergeExploreQuery(query, patch));
    if (next.signal !== 'logs') return false;
    const result = validatedSubmission(next, setErrors);
    if (!result) return false;
    preserveSearchRef.current = (['query', 'searchSyntax'] as const).filter(
      field => draft[field] !== committed[field] && next[field] !== committed[field]
    );
    const changedFields = scopedDraftFields(draft, committed, next, patch, preserveSearchRef.current);
    if (changedFields.length) publishDraft(mergeCommittedFields(draft, next, changedFields));
    setErrors({});
    onSubmitPatch({ ...patch, pageIndex: undefined });
    return true;
  };

  const removeFilters = (keys: readonly (keyof ExploreQueryPatch)[]) =>
    removeSubmissionFilters(keys, currentDraft.current, publishDraft, setErrors, onSubmitPatch);
  const removeFilter = (key: keyof ExploreQueryPatch) =>
    Boolean(draftFieldForQueryKey(draft, key)) && removeFilters([key]);

  const resetDraft = () => {
    publishDraft(draftFromQuery(query));
    setErrors({});
  };
  return {
    draft,
    errors,
    criteriaKey,
    updateField,
    submit,
    applyLogPatch,
    resetDraft,
    removeFilter,
    removeFilters
  };
}

function validatedSubmission(draft: ExploreSubmissionDraft, setErrors: (errors: ExploreSubmissionErrors) => void) {
  const result = buildSubmissionPatch(
    draft.signal === 'traces' && draft.traceStructure === undefined
      ? { ...draft, traceOperation: draft.traceOperation || TRACE_OPERATION_EMPTY }
      : draft
  );
  if (result.valid) return result;
  setErrors(Object.fromEntries(result.errors.map(error => [error.field, error.code])));
  return undefined;
}

function scopedDraftFields(
  draft: ExploreSubmissionDraft,
  committed: ExploreSubmissionDraft,
  next: ExploreSubmissionDraft,
  patch: ExploreQueryPatch,
  preserved: readonly string[]
) {
  const explicit = Object.keys(patch).flatMap(key => {
    const field = draftFieldForQueryKey(draft, key as keyof ExploreQueryPatch);
    return field ? [field] : [];
  });
  return [...new Set([...changedDraftFields(committed, next), ...explicit])].filter(
    field => !preserved.includes(field)
  );
}

function removeSubmissionFilters(
  keys: readonly (keyof ExploreQueryPatch)[],
  draft: ExploreSubmissionDraft,
  publishDraft: (next: ExploreSubmissionDraft) => void,
  setErrors: Dispatch<SetStateAction<ExploreSubmissionErrors>>,
  onSubmitPatch: (patch: ExploreQueryPatch) => void
) {
  if (!keys.length) return false;
  const fields = keys.flatMap(key => {
    const field = draftFieldForQueryKey(draft, key);
    return field ? [field] : [];
  });
  publishDraft(
    fields.reduce(
      (next, field) => ({
        ...next,
        [field]: clearedDraftField(field)
      }),
      draft
    )
  );
  setErrors(current => withoutErrors(current, fields));
  onSubmitPatch({
    ...Object.fromEntries(keys.map(key => [key, key === 'traceOperation' ? TRACE_OPERATION_EMPTY : undefined])),
    pageIndex: undefined
  });
  return true;
}

function withoutUpdatedFieldErrors(errors: ExploreSubmissionErrors, field: ExploreDraftField) {
  const fields = [field];
  if ((field === 'minDurationMs' || field === 'maxDurationMs') && errors.maxDurationMs === 'min_exceeds_max') {
    fields.push('maxDurationMs');
  }
  return withoutErrors(errors, fields);
}
