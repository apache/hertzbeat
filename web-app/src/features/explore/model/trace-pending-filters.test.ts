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

import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import type { TraceExploreQuery } from './explore-query';
import { draftFromQuery, type TraceExploreSubmissionDraft } from './explore-submission-model';
import { pendingTraceFilters } from './trace-pending-filters';

const t = ((key: string) => key) as TFunction;
const scope: TraceExploreQuery = { signal: 'traces', timeRange: 'last-30m' };
const filters = (patch: Partial<TraceExploreSubmissionDraft>, query = scope) =>
  pendingTraceFilters(query, { ...(draftFromQuery(query) as TraceExploreSubmissionDraft), ...patch }, t);

describe('hidden trace filter rail', () => {
  it('keeps applied scope separate from edits, ignoring the still visible operation input', () => {
    expect(
      filters({ query: 'GET /lookup' }, { ...scope, serviceName: 'checkout', environment: 'prod' })
    ).toBeUndefined();
    expect(filters({ serviceName: 'checkout' }, { ...scope, environment: 'prod' })).toEqual([
      { key: 'serviceName', label: 'explore.serviceName · checkout', clear: { field: 'serviceName', value: '' } }
    ]);
  });

  it('clears one pending exclusion without changing other clauses or a status predicate', () => {
    const items = filters({
      resourceFilter: 'cloud.region=west AND service.name NOT IN ("api", "db")',
      attributeFilter: 'hertzbeat.http.status_class=5xx AND http.method=GET'
    });
    expect(items).toEqual([
      {
        key: 'facet-serviceName',
        label: 'exploreTrace.facets.exclude exploreTrace.analytics.fields.serviceName · api, db',
        clear: { field: 'resourceFilter', value: 'cloud.region = west' }
      },
      {
        key: 'http',
        label: 'exploreTrace.httpStatus · 5xx',
        clear: { field: 'attributeFilter', value: 'http.method=GET' }
      }
    ]);
  });

  it.each([
    { scope, resourceFilter: 'service.name IN ("api") AND service.name != "db"' },
    { scope: { ...scope, serviceName: 'fixed' }, resourceFilter: 'service.name IN ("api","db")' },
    { scope: { ...scope, entityId: '12' }, resourceFilter: 'service.name IN ("api","db")' }
  ])('leaves protected and ambiguous filters in the original editor', ({ scope, resourceFilter }) => {
    expect(filters({ resourceFilter }, scope)).toEqual([{ key: 'resourceFilter', label: 'exploreLog.resourceFilter' }]);
  });
});
