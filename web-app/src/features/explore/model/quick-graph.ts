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
import { quickGraphHash } from '@/shared/navigation/quick-graph';
import { normalizeInvestigationTimeZone, type ExactTimeWindow } from '@/shared/query-context';
import { timeRangeMilliseconds, type MetricExploreQuery } from './explore-query';
import { buildExploreSharePath } from './explore-share-link';
import { parseExploreQuery } from './explore-url-model';

export function initialQuickGraphQuery(
  exploreSearch: string | undefined,
  originWindow: ExactTimeWindow | undefined,
  now: number
): MetricExploreQuery {
  const source = exploreSearch === undefined ? undefined : parseExploreQuery(new URLSearchParams(exploreSearch));
  const query: MetricExploreQuery =
    source?.signal === 'metrics' ? { ...source } : { signal: 'metrics', timeRange: 'last-1h' };
  delete query.savedView;
  delete query.returnTo;
  delete query.servicesReturnTo;
  delete query.dashboardReturnTo;
  delete query.autoRefreshMs;
  const end = query.end ?? originWindow?.to ?? now;
  const start =
    query.start ??
    (source?.signal !== 'metrics' && originWindow ? originWindow.from : end - timeRangeMilliseconds(query.timeRange));
  return {
    ...query,
    start,
    end,
    windowMode: undefined,
    timeZone: normalizeInvestigationTimeZone(query.timeZone) ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  };
}

export function quickGraphSharePath(query: MetricExploreQuery, window: ExactTimeWindow, title: string) {
  const path = buildExploreSharePath(
    query,
    'exact',
    window,
    query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  );
  return path ? path + quickGraphHash(title) : undefined;
}
