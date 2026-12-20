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
import type { ExactTimeWindow } from '@/shared/query-context';
import { exploreHandoffState, type ExploreQuery } from '../model/explore-query';
import type { SharedExploreSubmissionDraft } from '../model/explore-submission-types';
import { sharedSubmissionPatch } from '../model/explore-submission-shared';

const requestProposal: typeof import('../api/metric-ask-api').generateMetricProposal = async (...args) => {
  const { generateMetricProposal } = await import('../api/metric-ask-api');
  return generateMetricProposal(...args);
};

export function useMetricAskContext(
  query: ExploreQuery,
  draft: SharedExploreSubmissionDraft,
  window: ExactTimeWindow | undefined
) {
  const { session } = useSession();
  if (
    query.signal !== 'metrics' ||
    (draft.source ?? query.source ?? 'external') !== 'external' ||
    exploreHandoffState(query) === 'invalid'
  )
    return undefined;
  const exact = evidenceWindow(query, window);
  if (!exact) return undefined;
  const { serviceName, serviceNamespace, environment, instance, endpoint } = sharedSubmissionPatch(draft);
  const scope = {
    start: exact.from,
    end: exact.to,
    entityId: query.entityId,
    serviceName,
    serviceNamespace,
    environment,
    collectorId: query.collectorId,
    instance,
    endpoint,
    operationName: query.operationName
  };
  return {
    scope,
    requestProposal,
    identity: JSON.stringify([session?.username, session?.workspaceId, session?.roles])
  };
}

function evidenceWindow(query: ExploreQuery, fallback: ExactTimeWindow | undefined) {
  return query.start && query.end && query.windowMode !== 'preset' ? { from: query.start, to: query.end } : fallback;
}
