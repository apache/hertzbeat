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

import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import { exploreInvestigationRoute } from './explore-investigation-model';
import { buildExplorePath, mergeExploreQuery, normalizeExploreReturnTo, parseExploreQuery } from './explore-model';
import { createTraceNavigation } from './explore-trace-navigation';
import type { ExplorePageResultState } from './explore-result-model';
import type { ExploreQuery, LogExploreQuery, TraceExploreQuery } from './explore-query';

function investigationOrigin(query: ExploreQuery) {
  const path = normalizeExploreReturnTo(query.returnTo);
  const list = path?.startsWith(applicationRoutePaths.explore + '?')
    ? parseExploreQuery(new URLSearchParams(path.split('?')[1]))
    : undefined;
  if (list && (list.source ?? 'external') !== (query.source ?? 'external')) return;
  return { path, list };
}

function withoutSelection(query: ExploreQuery) {
  return mergeExploreQuery(query, {
    traceId: undefined,
    spanId: undefined,
    logRecordUid: undefined,
    returnTo: undefined
  });
}

export function backToResultsPath(query: TraceExploreQuery | LogExploreQuery) {
  return investigationOrigin(query)?.path ?? buildExplorePath(withoutSelection(query));
}

export function traceBackgroundQuery(query: ExploreQuery): ExploreQuery {
  if (exploreInvestigationRoute(query).kind !== 'trace') return query;
  const list = investigationOrigin(query)?.list;
  if (list && exploreInvestigationRoute(list).kind === 'inactive' && !(list.signal === 'logs' && list.live)) {
    return list;
  }
  return withoutSelection(query);
}

export function traceBackgroundPath(query: ExploreQuery) {
  const source = normalizeExploreReturnTo(query.returnTo);
  if (query.signal === 'traces' && query.traceId && source?.startsWith(applicationRoutePaths.topology + '?'))
    return source;
  return buildExplorePath(traceBackgroundQuery(query));
}

export function traceSiblingPaths(query: ExploreQuery, focused: ExploreQuery, result: ExplorePageResultState) {
  if (
    query.signal !== 'traces' ||
    focused.signal !== 'traces' ||
    result.kind !== 'ready' ||
    result.signal !== 'traces'
  ) {
    return {};
  }
  const rows = result.data.content;
  const index = rows.findIndex(row => row.traceId === focused.traceId);
  if (index < 0) return {};
  const { links } = createTraceNavigation(rows, query, result.window, focused.timeZone ?? 'UTC', '');
  return {
    previous: index > 0 ? links[rows[index - 1]!.traceId] : undefined,
    next: index + 1 < rows.length ? links[rows[index + 1]!.traceId] : undefined
  };
}
