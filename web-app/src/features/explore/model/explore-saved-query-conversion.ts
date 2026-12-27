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

import { normalizeLogSearch } from './explore-log-search-migration';
import { parseSavedExploreQuery } from './explore-saved-query-schema';
import { buildExplorePath, parseExploreQuery } from './explore-url-model';
import type { ExploreQuery, ExploreSignal } from './explore-query';

export function parseSavedQueryRoute(signal: ExploreSignal, route: string): ExploreQuery | undefined {
  const url = localSavedRoute(signal, route);
  if (!url) return undefined;
  const params = url.searchParams;
  if (new Set(params.keys()).size !== params.size) return undefined;
  const parsed = parseExploreQuery(params);
  const canonical = new URL(buildExplorePath(parsed), 'https://hertzbeat.local').searchParams;
  // General URL parsing may default or discard unsupported inputs; a saved record may not.
  for (const [key, value] of params) {
    const expected =
      signal === 'logs' && key === 'query'
        ? normalizeLogSearch({ query: value, searchSyntax: params.get('searchSyntax') ?? undefined }).query
        : value;
    if (canonical.get(key) !== expected && !omittedDefault(signal, key, value, canonical)) return undefined;
  }
  const query = { ...parsed } as ExploreQuery & { pageIndex?: number };
  delete query.pageIndex;
  delete query.returnTo;
  if (query.signal !== 'traces') delete query.traceReturnTo;
  delete query.servicesReturnTo;
  delete query.dashboardReturnTo;
  // A saved-view link gets its conditions from another record. Removing its key would run the default query.
  if (query.savedView && isSavedViewReference(new URL(buildExplorePath(query), url).searchParams)) return undefined;
  delete query.savedView;
  return parseSavedExploreQuery(query);
}

export function isSavedViewReference(search: string | URLSearchParams) {
  const params = new URLSearchParams(search);
  return (
    params.has('savedView') &&
    [undefined, 'structured-v1'].includes(params.get('searchSyntax') ?? undefined) &&
    [...params.keys()].every(key => ['signal', 'timeRange', 'savedView', 'searchSyntax'].includes(key))
  );
}

function localSavedRoute(signal: ExploreSignal, route: string) {
  if (
    !route.startsWith(applicationRoutePaths.explore + '?') ||
    route.includes('#') ||
    /[\\\r\n]|%(?![0-9a-f]{2})/iu.test(route)
  )
    return undefined;
  let url: URL;
  try {
    url = new URL(route, 'https://hertzbeat.local');
  } catch {
    return undefined;
  }
  if (url.pathname !== applicationRoutePaths.explore || url.searchParams.get('signal') !== signal) return undefined;
  return url;
}

const sharedDefaults = { page: '0', autoRefresh: '0', source: 'external' };
const signalDefaults: Record<ExploreSignal, Record<string, string>> = {
  metrics: sharedDefaults,
  logs: { ...sharedDefaults, mode: 'history', live: 'false', hideInternal: 'false', hideNoise: 'false' },
  traces: { ...sharedDefaults, sort: 'newest', errorOnly: 'false', hideInternal: 'false' }
};
function omittedDefault(signal: ExploreSignal, key: string, value: string, canonical: URLSearchParams) {
  return !canonical.has(key) && signalDefaults[signal][key] === value;
}
