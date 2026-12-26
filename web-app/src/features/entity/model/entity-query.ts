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

import { entityPageSizes, entitySortFields, entitySortOrders, type EntityQuery } from './entity-contract';
import { normalizeInvestigationTimeZone, parseQueryContext, writeQueryContext } from '@/shared/query-context';
import { entityRoutePaths, parseInternalRouteUrl } from '@/shared/navigation/app-paths';

const filterKeys = [
  'search',
  'type',
  'status',
  'owner',
  'source',
  'environment',
  'lifecycle',
  'tier',
  'system'
] as const;

export function readEntityQuery(params: URLSearchParams): EntityQuery {
  const filters = Object.fromEntries(filterKeys.map(key => [key, params.get(key)?.trim() ?? ''])) as Record<
    (typeof filterKeys)[number],
    string
  >;
  return {
    ...filters,
    sort: member(entitySortFields, params.get('sort')) ?? 'gmtUpdate',
    order: member(entitySortOrders, params.get('order')) ?? 'desc',
    pageIndex: pageIndex(params.get('pageIndex')),
    pageSize: pageSize(params.get('pageSize'))
  };
}

export function writeEntityQuery(query: EntityQuery, patch: Partial<EntityQuery> = {}) {
  const changedFilter = filterKeys.some(key => patch[key] !== undefined && patch[key] !== query[key]);
  const next = { ...query, ...patch, pageIndex: changedFilter ? 0 : (patch.pageIndex ?? query.pageIndex) };
  const params = new URLSearchParams({
    sort: next.sort,
    order: next.order,
    pageIndex: String(next.pageIndex),
    pageSize: String(next.pageSize)
  });
  filterKeys.forEach(key => {
    if (next[key]) params.set(key, next[key]);
  });
  return params;
}

export function safeEntityListPath(value?: string | null) {
  const url = parseInternalRouteUrl(value);
  if (!url || url.pathname !== entityRoutePaths.list) return entityRoutePaths.list;
  if (!url.search) return entityRoutePaths.list;
  const query = writeCatalogQuery(url.searchParams, readEntityQuery(url.searchParams));
  return `${entityRoutePaths.list}?${query}`;
}

export function readObservedPage(params: URLSearchParams) {
  const page = pageIndex(params.get('observedPage'));
  return page <= 2_147_483_647 ? page : 0;
}

export function catalogTime(params: URLSearchParams) {
  const time = new URLSearchParams();
  for (const key of ['start', 'end']) {
    const value = params.get(key);
    if (value !== null) {
      const valid =
        params.getAll(key).length === 1 &&
        /^\d{1,16}$/u.test(value) &&
        Number.isFinite(new Date(Number(value)).getTime());
      time.set(key, valid ? value : '');
    }
  }
  if (params.has('timeZone')) {
    const zone =
      params.getAll('timeZone').length === 1 ? normalizeInvestigationTimeZone(params.get('timeZone')) : undefined;
    time.set('timeZone', zone ?? '');
  }
  return time;
}

export function writeCatalogQuery(params: URLSearchParams, query: EntityQuery, patch: Partial<EntityQuery> = {}) {
  const next = writeEntityQuery(query, patch);
  for (const [key, value] of catalogTime(params)) next.set(key, value);
  const page = readObservedPage(params);
  const changed = filterKeys.some(key => patch[key] !== undefined && patch[key] !== query[key]);
  if (!changed && page) next.set('observedPage', String(page));
  return writeQueryContext(next, parseQueryContext(next));
}

function pageIndex(value: string | null) {
  if (!value || !/^(?:0|[1-9]\d*)$/.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

function pageSize(value: string | null): (typeof entityPageSizes)[number] {
  const parsed = Number(value);
  return entityPageSizes.includes(parsed as (typeof entityPageSizes)[number])
    ? (parsed as (typeof entityPageSizes)[number])
    : 10;
}

function member<const Values extends readonly string[]>(values: Values, value: string | null) {
  return values.includes(value as Values[number]) ? (value as Values[number]) : undefined;
}
