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

import { z } from 'zod';
import { apiMessageGet } from '@/core/http/api-message';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { LogExploreQuery } from '../model/explore-model';
import { LOG_SCOPE_DIMENSIONS, type LogScopeDimension } from '../model/explore-log-scope-suggestions';
import { calculatedRequestBase, postCalculatedFacet } from './explore-log-calculated-v2-api';
import type { CalculatedFacetRequest } from './explore-log-calculated-v2-types';
import { buildSignalApiPath } from './explore-api';

const groupSchema = z.object({
  groupBy: z.string(),
  groups: z.array(z.object({ value: z.string(), count: z.number().int().nonnegative().safe() })).max(20)
});
export function buildLogScopeSuggestionRequest(
  query: LogExploreQuery,
  window: ExactTimeWindow,
  dimension: LogScopeDimension
): string | CalculatedFacetRequest {
  const scoped = { ...query, start: window.from, end: window.to, windowMode: undefined };
  if (query.logCalculatedV2 !== undefined) {
    // Scope suggestions retain the selected dimension, unlike the facet picker.
    return {
      ...calculatedRequestBase(scoped),
      operation: { kind: 'facet', field: 'builtin:' + dimension, limit: 20 }
    };
  }
  const params = new URLSearchParams(buildSignalApiPath(scoped).split('?')[1]);
  params.delete('pageIndex');
  params.delete('pageSize');
  params.set('groupBy', LOG_SCOPE_DIMENSIONS[dimension]);
  params.set('limit', '20');
  params.set('orderBy', 'count-desc');
  return `/api/logs/stats/group-by?${params}`;
}
export async function loadLogScopeSuggestions(
  request: string | CalculatedFacetRequest,
  dimension: LogScopeDimension,
  signal?: AbortSignal
) {
  if (typeof request !== 'string') {
    if (request.operation.field !== 'builtin:' + dimension) throw new Error('Log suggestion dimension mismatch');
    const response = await postCalculatedFacet(request, signal);
    return suggestionValues(response.result.values.map(item => String(item.value)));
  }
  const response = groupSchema.parse(await apiMessageGet(request, signal ? { signal } : undefined));
  if (response.groupBy !== LOG_SCOPE_DIMENSIONS[dimension]) throw new Error('Log suggestion dimension mismatch');
  return suggestionValues(response.groups.map(group => group.value));
}

function suggestionValues(values: string[]) {
  return [...new Set(values.filter(value => value.trim() && value.toLowerCase() !== 'unknown'))];
}
