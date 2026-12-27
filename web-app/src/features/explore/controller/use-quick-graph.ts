/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { useState } from 'react';
import { useSession } from '@/core/auth/session-context';
import { encodeMetricView, type MetricView } from '@/platform/perses';
import type { ExactTimeWindow } from '@/shared/query-context';
import {
  exploreHandoffState,
  mergeExploreQuery,
  timeRangeMilliseconds,
  type ExploreQueryPatch
} from '../model/explore-model';
import { hasUnappliedExploreDraft } from '../model/explore-saved-query-view-model';
import { initialQuickGraphQuery, quickGraphSharePath } from '../model/quick-graph';
import { isMetricConsole } from '../model/explore-signal-contract';
import { metricResultState } from '../model/explore-signal-model';
import { pageFailureKind } from './explore-page-failure';
import { useExploreHistory } from './use-explore-history';
import { useExploreSubmission } from './use-explore-submission';
import { useMetricPlanEditor } from './use-metric-plan-editor';
import { hasSavedViewWriteRole } from './use-saved-query-active-context';

export function useQuickGraph(search: string | undefined, originWindow: ExactTimeWindow | undefined) {
  const [query, setQuery] = useState(() => initialQuickGraphQuery(search, originWindow, Date.now()));
  const [revision, setRevision] = useState(0);
  const update = (patch: ExploreQueryPatch) => {
    const now = Date.now();
    setQuery(previous => {
      const next = mergeExploreQuery(previous, patch);
      if (next.signal !== 'metrics') return previous;
      if (next.start !== undefined && next.end !== undefined) return next;
      return { ...next, start: now - timeRangeMilliseconds(next.timeRange), end: now, windowMode: undefined };
    });
  };
  const submission = useExploreSubmission(query, patch => {
    update(patch);
    setRevision(value => value + 1);
  });
  const timeWindow = { from: query.start!, to: query.end! };
  const metricEditor = useMetricPlanEditor(submission, query, timeWindow);
  const valid = exploreHandoffState(query) !== 'invalid';
  const { queryResult } = useExploreHistory(query, timeWindow, valid, revision, true);
  const { session } = useSession();
  const evidence = queryResult.data?.signal === 'metrics' ? queryResult.data.data : undefined;
  const data = evidence && isMetricConsole(evidence) ? evidence : undefined;
  const state = data ? metricResultState(data) : { kind: 'selection_required' as const };
  const dirty = hasUnappliedExploreDraft(query, submission.draft);
  const canWrite = hasSavedViewWriteRole(session?.roles);
  const canDeclare = canWrite && !dirty;
  return {
    canDeclare,
    query,
    submission,
    metricEditor,
    timeWindow,
    state,
    data,
    revision,
    update,
    valid,
    loading: queryResult.isFetching,
    failure: queryResult.error ? pageFailureKind(queryResult.error) : undefined,
    dirty,
    canWrite,
    sharePath: (title: string) => quickGraphSharePath(query, timeWindow, title),
    updateView: (view: MetricView) => update({ metricView: encodeMetricView(view) }),
    retry: async () => {
      await queryResult.refetch();
    }
  };
}
