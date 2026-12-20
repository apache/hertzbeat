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

import { useSession } from '@/core/auth/session-context';
import { useQueryContextOptional, type QueryContext, type ExactTimeWindow } from '@/shared/query-context';
import { buildLogStatsApiPath } from '../api/explore-signal-paths';
import {
  exploreHandoffState,
  exploreUsesExactWindow,
  mergeManualExploreQuery,
  exploreQueryContext,
  type ExploreQuery,
  type LogExploreQuery
} from '../model/explore-model';
import {
  buildSubmissionPatch,
  type ExploreSubmissionViewModel,
  type LogExploreSubmissionDraft
} from '../model/explore-submission-model';
import type { LogAskContext } from '../model/log-ask';

const request: LogAskContext['request'] = async (...args) => {
  const { generateLogProposal } = await import('../api/log-ask-api');
  return generateLogProposal(...args);
};

export function useLogAskContext(
  query: ExploreQuery,
  submission: ExploreSubmissionViewModel,
  window?: ExactTimeWindow
): LogAskContext | undefined {
  const { session } = useSession();
  const shared = useQueryContextOptional();
  const { draft } = submission;
  if (!session || query.signal !== 'logs' || draft.signal !== 'logs') return;
  const scope = logAskScope(query, draft, shared?.context ?? exploreQueryContext(query), window);
  if (!scope) return;
  return {
    scope,
    identity: JSON.stringify([
      session.username,
      session.workspaceId,
      session.roles,
      scope,
      draft.query,
      query.timeRange,
      query.timeZone,
      submission.criteriaKey
    ]),
    literal: Boolean(draft.query.trim() && draft.searchSyntax !== 'structured-v1'),
    timeZone: query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    pendingWindow: draft.logAskWindow,
    request,
    apply(search, proposedWindow) {
      if (proposedWindow) submission.updateField({ field: 'logAskWindow', value: proposedWindow });
      submission.updateField({ field: 'searchSyntax', value: 'structured-v1' });
      submission.updateField({ field: 'query', value: search });
    }
  };
}

function logAskScope(
  query: LogExploreQuery,
  draft: LogExploreSubmissionDraft,
  context: QueryContext,
  window?: ExactTimeWindow
) {
  if (!ordinaryList(query, draft)) return;
  if (!window && !exploreUsesExactWindow(query)) return;
  const result = buildSubmissionPatch(draft);
  if (!result.valid) return;
  const scoped = mergeManualExploreQuery(query, context, result.patch);
  if (scoped.signal !== 'logs' || exploreHandoffState(scoped) === 'invalid') return;
  if (exploreHandoffState(query) === 'scoped' && exploreHandoffState(scoped) !== 'scoped') return;
  // The ordinary overview carries every list predicate, without pagination or sort controls.
  const params = new URLSearchParams(buildLogStatsApiPath(scoped, 'overview', window?.to).split('?')[1]);
  params.delete('source');
  if (draft.logAskWindow) {
    params.set('start', String(draft.logAskWindow.start));
    params.set('end', String(draft.logAskWindow.end));
  }
  return Object.fromEntries(params);
}

function ordinaryList(query: LogExploreQuery, draft: LogExploreSubmissionDraft) {
  const source = draft.source ?? query.source ?? 'external';
  if (source !== 'external' || exploreHandoffState(query) === 'invalid') return false;
  return ![
    query.live,
    query.logRecordUid,
    draft.logAnalysis,
    draft.logAggregation,
    draft.logTransactions,
    draft.logCalculated,
    draft.logCalculatedV2,
    draft.logSubquery,
    draft.logReferenceJoin
  ].some(Boolean);
}
