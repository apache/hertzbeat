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
import { postTraceOperationQuery } from './explore-trace-operation-http';
import { resolveTraceOperationEntity } from './explore-trace-operation-entity';
import { ApiMessageError } from '@/core/http/api-message';
import { getSession } from '@/core/auth/session-api';
import {
  traceFacetSchema,
  traceGroupsSchema,
  traceHistogramSchema,
  traceSpanPageSchema,
  type TraceFacet,
  type TraceGroups,
  type TraceHistogram,
  type TraceSpanPage
} from '@/platform/perses';
import type { TraceExploreQuery } from '../model/explore-query';
import type { ExactTimeWindow } from '@/shared/query-context';
import { ExploreSignalUnavailableError } from '../model/explore-signal-contract';
import {
  buildTraceOperationRequest,
  serializeTraceOperationRequest,
  type TraceOperationRequest
} from './explore-trace-operation-request';
import { incompatible, parseTraceOperationReceipt } from './explore-trace-operation-receipt';
import { parseTracePage } from './explore-trace-schema';
import { z } from 'zod';
export async function executeTraceOperation(request: TraceOperationRequest, signal?: AbortSignal) {
  const session = await getSession({ signal: signal ?? null });
  if (!session.authenticated || !session.workspaceId)
    throw new ApiMessageError('Authentication required', { status: 401 });
  const entity = await resolveTraceOperationEntity(request.scope.entityId, signal);
  const body = { ...request, requestId: crypto.randomUUID() };
  try {
    const raw = await postTraceOperationQuery(serializeTraceOperationRequest(body), signal, request.source);
    if (signal?.aborted) throw signal.reason;
    return parseTraceOperationReceipt(raw, body, session.workspaceId, entity);
  } catch (error) {
    if (error instanceof ApiMessageError && error.status === 404) throw incompatible();
    throw error;
  }
}
export async function loadTraceOperationList(query: TraceExploreQuery, window: ExactTimeWindow, signal?: AbortSignal) {
  const request = buildTraceOperationRequest(query, window, { kind: 'list', population: 'matched_traces' });
  const { evidence } = await executeTraceOperation(request, signal);
  if (evidence.state === 'unavailable') throw new ExploreSignalUnavailableError();
  const parsed = z
    .object({
      content: z.array(z.unknown()),
      totalElements: z.number().int().safe().nonnegative(),
      pageIndex: z.number().int(),
      pageSize: z.number().int().positive(),
      sort: z.enum(['newest', 'duration_desc']),
      outsideRetention: z.literal(true).optional()
    })
    .strict()
    .safeParse(evidence.data);
  if (!parsed.success) throw incompatible();
  const data = parsed.data;
  if (
    data.pageIndex !== request.options.pageIndex ||
    data.pageSize !== request.options.pageSize ||
    data.sort !== request.options.sort ||
    (data.outsideRetention && (!request.scope.spanId || data.totalElements !== 0 || evidence.coverage?.truncated))
  )
    throw incompatible();
  const page = parseTracePage(
    {
      ...data,
      number: data.pageIndex,
      size: data.pageSize,
      totalPages: Math.ceil(data.totalElements / data.pageSize),
      query: {
        sort: data.sort,
        coverage: 'bounded',
        rowLimit: evidence.coverage!.rowLimit,
        truncated: evidence.coverage!.truncated
      }
    },
    data.pageIndex,
    data.pageSize,
    data.sort
  );
  return data.outsideRetention ? { ...page, outsideRetention: true as const } : page;
}
type AnalyticsResults = { histogram: TraceHistogram; facets: TraceFacet; groups: TraceGroups; spans: TraceSpanPage };
const schemas = {
  histogram: traceHistogramSchema,
  facets: traceFacetSchema,
  groups: traceGroupsSchema,
  spans: traceSpanPageSchema
};
export async function loadTraceOperationAnalytics<K extends keyof AnalyticsResults>(
  request: TraceOperationRequest & { shape: K },
  signal?: AbortSignal
): Promise<AnalyticsResults[K]> {
  const { evidence } = await executeTraceOperation(request, signal);
  const parsed = schemas[request.shape].safeParse(evidence);
  if (!parsed.success) throw incompatible();
  const data = parsed.data.data;
  if (
    data &&
    (('field' in data && data.field !== request.options.field) ||
      ('groupBy' in data && (data.groupBy !== request.options.field || data.orderBy !== request.options.orderBy)) ||
      ('pageIndex' in data &&
        (data.pageIndex !== request.options.pageIndex ||
          data.pageSize !== request.options.pageSize ||
          data.sort !== request.options.sort)))
  )
    throw incompatible();
  return parsed.data as AnalyticsResults[K];
}
