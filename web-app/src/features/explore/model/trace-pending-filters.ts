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

import type { TraceExploreQuery } from './explore-query';
import {
  draftFromQuery,
  type ExploreDraftFieldUpdate,
  type TraceExploreSubmissionDraft
} from './explore-submission-model';
import { readTraceFacetGroup, traceFacetClearAction } from './explore-trace-facet-action';
import { readTraceView } from './explore-trace-view';
import { traceHttpStatusFilter } from './trace-http-status-filter';

type Item = { key: string; label: string; clear?: ExploreDraftFieldUpdate };

const textFilters = [
  ['serviceName', 'explore.serviceName'],
  ['environment', 'explore.environment'],
  ['serviceNamespace', 'explore.serviceNamespace'],
  ['instance', 'explore.instanceId'],
  ['endpoint', 'explore.httpRouteTemplate'],
  ['traceId', 'explore.traceId'],
  ['spanId', 'explore.spanId'],
  ['minDurationMs', 'exploreTrace.minDuration'],
  ['maxDurationMs', 'exploreTrace.maxDuration']
] as const;

export function pendingTraceFilters(query: TraceExploreQuery, draft: TraceExploreSubmissionDraft, t: TFunction) {
  const base = draftFromQuery(query);
  if (base.signal !== 'traces') return;
  const filters: Item[] = [];
  for (const [field, label] of textFilters) {
    const value = draft[field];
    if (base[field] === value) continue;
    filters.push(
      value?.trim()
        ? { key: field, label: t(label) + ' · ' + value, clear: { field, value: '' } }
        : { key: field, label: t('exploreTrace.facets.pendingClear', { field: t(label) }) }
    );
  }
  appendGroups(filters, query, draft, base, t);
  const { status, attributes } = traceHttpStatusFilter(draft.attributeFilter);
  if (status && status !== traceHttpStatusFilter(base.attributeFilter).status) {
    filters.push({
      key: 'http',
      label: t('exploreTrace.httpStatus') + ' · ' + status,
      clear: { field: 'attributeFilter', value: attributes }
    });
  }
  appendRemaining(filters, query, draft, base, t);
  return filters.length ? filters : undefined;
}

function appendRemaining(
  filters: Item[],
  query: TraceExploreQuery,
  draft: TraceExploreSubmissionDraft,
  base: TraceExploreSubmissionDraft,
  t: TFunction
) {
  const spans = readTraceView(query.traceView)?.population === 'matched_spans';
  if (base.errorOnly !== draft.errorOnly) {
    const label = t(spans ? 'exploreTrace.errorSpansOnly' : 'exploreTrace.errorTracesOnly');
    filters.push({
      key: 'errorOnly',
      label: draft.errorOnly ? label : t('exploreTrace.facets.pendingClear', { field: label }),
      clear: { field: 'errorOnly', value: base.errorOnly }
    });
  }
  for (const [key, label] of [
    ['sort', 'exploreTrace.sort.label'],
    ['hideInternal', 'exploreTrace.hideInternal'],
    ['spanScope', 'exploreTrace.spanScope'],
    ['resourceFilter', 'exploreLog.resourceFilter'],
    ['attributeFilter', 'exploreTrace.attributeFilter'],
    ['traceOperation', 'exploreTrace.analytics.fields.operationName']
  ] as const) {
    if (draft[key] === base[key] || filters.some(item => item.clear?.field === key)) continue;
    filters.push({ key, label: draft[key] ? t(label) : t('exploreTrace.facets.pendingClear', { field: t(label) }) });
  }
}

function appendGroups(
  filters: Item[],
  query: TraceExploreQuery,
  draft: TraceExploreSubmissionDraft,
  base: TraceExploreSubmissionDraft,
  t: TFunction
) {
  for (const field of ['serviceName', 'environment', 'operationName'] as const) {
    const next = readTraceFacetGroup(draft, query, field);
    if (next.state !== 'ready' || !next.values.length) continue;
    const current = readTraceFacetGroup(base, query, field);
    if (
      current.mode === next.mode &&
      current.values.length === next.values.length &&
      next.values.every((v, i) => v === current.values[i])
    )
      continue;
    const clear = traceFacetClearAction(draft, query, field);
    if (!clear) continue;
    const mode = next.mode === 'exclude' ? t('exploreTrace.facets.exclude') + ' ' : '';
    const label = mode + t(`exploreTrace.analytics.fields.${field}`) + ' · ' + next.values.join(', ');
    filters.push({ key: 'facet-' + field, label, clear });
  }
}
