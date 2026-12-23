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

import type { Location, NavigateFunction, SetURLSearchParams } from 'react-router-dom';
import type { LogAskTimePatch } from '../model/log-ask-window';
import type { ExactTimeWindow, QueryContext } from '@/shared/query-context';
import {
  buildExplorePath,
  mergeExploreContextChanges,
  mergeExploreQuery,
  mergeManualExploreQuery,
  querySubmissionTimePatch,
  type ExploreQuery,
  type ExploreQueryPatch
} from '../model/explore-model';

import { metricSessionFromLocation } from '../model/metric-session-entry';

export function exploreQueryNavigation(
  query: ExploreQuery,
  context: QueryContext,
  window: ExactTimeWindow | undefined,
  update: (path: string) => void
) {
  return {
    updateQuery: (changes: ExploreQueryPatch) => {
      const timePatch =
        changes.signal && changes.signal !== query.signal ? querySubmissionTimePatch(query, window) : {};
      const next = mergeExploreQuery(query, mergeExploreContextChanges(context, { ...changes, ...timePatch }));
      update(buildExplorePath(next));
    },
    updateManualQuery: (changes: ExploreQueryPatch, proposedTime?: LogAskTimePatch) => {
      const manual = mergeManualExploreQuery(query, context, changes);
      const next = proposedTime
        ? mergeExploreQuery(manual, {
            ...proposedTime,
            ...(proposedTime.start == null
              ? {}
              : { windowMode: undefined, timeZone: query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone })
          })
        : manual;
      update(buildExplorePath(next));
    }
  };
}

export function updateExploreSearch(
  path: string,
  signal: ExploreQuery['signal'],
  location: Location,
  navigate: NavigateFunction,
  setSearchParams: SetURLSearchParams
) {
  const marker = path.indexOf('?');
  const nextSearch = new URLSearchParams(marker < 0 ? '' : path.slice(marker + 1));
  if (signal === 'logs' && location.hash === '#saved-queries') {
    void navigate({ pathname: location.pathname, search: `?${nextSearch.toString()}`, hash: location.hash });
  } else {
    const metricSession =
      signal === 'metrics' && nextSearch.get('signal') === 'metrics' && !nextSearch.has('savedView')
        ? metricSessionFromLocation(location.state)
        : undefined;
    setSearchParams(nextSearch, metricSession ? { state: { metricSession } } : undefined);
  }
}
