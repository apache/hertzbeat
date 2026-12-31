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

import type { FormEvent } from 'react';

import type { LogQueryBuilderViewModel } from '../model/explore-log-builder-model';
import type { RecentLogSearchesViewModel } from '../model/explore-recent-log-searches';
import type {
  ExploreDraftFieldUpdate,
  ExploreSubmissionViewModel,
  LogExploreSubmissionDraft
} from '../model/explore-submission-model';
import { useExploreSubmitFocus } from './use-metric-submit-focus';
import { useLogEditorMode } from './explore-log-editor-mode';

export function useExploreQueryCommand({
  submission,
  editor,
  history
}: {
  submission: ExploreSubmissionViewModel;
  editor: LogQueryBuilderViewModel;
  history: RecentLogSearchesViewModel;
}) {
  const { mode, lossless, changeMode } = useLogEditorMode(submission.draft);
  const { queryRef, requestFocus, traceRail } = useExploreSubmitFocus(submission);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    submission.submit();
    requestFocus();
    history.record(submission.draft);
  };
  return {
    queryRef,
    traceRail,
    mode,
    lossless,
    changeMode,
    submit,
    restore: (entry: LogExploreSubmissionDraft) => restoreLogFilters(editor, submission, entry)
  };
}

function restoreLogFilters(
  editor: LogQueryBuilderViewModel,
  submission: ExploreSubmissionViewModel,
  entry: LogExploreSubmissionDraft
) {
  editor.reset();
  Object.entries({
    logAskWindow: undefined,
    logGroupSelection: undefined,
    logAnalysis: undefined,
    logSort: undefined,
    logNumericRange: undefined,
    sort: 'newest',
    ...entry
  }).forEach(([field, value]) => {
    if (field !== 'signal' && field !== 'executedAt')
      submission.updateField({ field, value } as ExploreDraftFieldUpdate);
  });
}
