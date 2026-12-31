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
import { serviceProfileSchema } from '@/shared/service-catalog/service-profile';
import { parseEntitySummary, redIdentitySchema, redValuesSchema } from '@/features/entity/queries';
import { serviceSortKeys } from '@/shared/navigation/services-path';
const count = z.number().int().nonnegative().safe();
const serviceIdentitySchema = redIdentitySchema.extend({ entityId: redIdentitySchema.shape.entityId.nullable() });
export type ServiceIdentity = z.output<typeof serviceIdentitySchema>;
const serviceRow = z.object({
  entity: z.unknown().transform(value => (value === null ? null : parseEntitySummary(value))),
  identity: serviceIdentitySchema.nullable(),
  profile: serviceProfileSchema.nullish(),
  registrationConflict: z.boolean().optional(),
  registrationDetached: z.boolean().optional(),
  nodeId: z.string().min(1).nullish(),
  signals: z
    .array(z.enum(['metrics', 'logs', 'traces']))
    .max(3)
    .optional(),
  summary: redValuesSchema.nullable(),
  state: z.enum(['ready', 'empty', 'unresolved'])
});
function hasServiceIdentity(row: z.output<typeof serviceRow>) {
  const { entity, identity } = row;
  if (!entity) return Boolean(row.signals?.length && identity?.entityType === 'service' && identity.entityId === null);
  if (entity.type !== 'service' || row.registrationConflict) return false;
  return !identity || (identity.entityType === 'service' && identity.entityId === String(entity.id));
}
const rowSchema = serviceRow.superRefine((row, ctx) => {
  if (
    !hasServiceIdentity(row) ||
    (row.state === 'unresolved' ? row.identity !== null || row.summary !== null : !row.identity) ||
    (row.state === 'ready' ? !row.summary || row.summary.requestCount <= 0 : row.summary !== null)
  )
    ctx.addIssue({ code: 'custom', message: 'Contradictory service observation' });
});
export const serviceObservationPageSchema = z
  .object({
    state: z.enum(['ready', 'scope_too_large', 'unavailable']),
    candidateLimit: z.literal(500).nullable(),
    totalElements: count.nullable(),
    signalCounts: z
      .object({ all: count.optional(), metrics: count.optional(), logs: count.optional(), traces: count.optional() })
      .optional(),
    pageIndex: count,
    pageSize: z.literal(10),
    sort: z.enum(serviceSortKeys),
    order: z.enum(['asc', 'desc']),
    window: z.object({ start: count, end: count }),
    population: z.literal('observed_server_spans'),
    source: z.enum(['greptime_flow', 'greptime_native_otlp']),
    resolutionSeconds: z.union([z.literal(60), z.literal(0)]),
    content: z.array(rowSchema).max(10)
  })
  .superRefine((page, ctx) => {
    const valid =
      page.state === 'ready'
        ? page.totalElements !== null &&
          (page.candidateLimit === null
            ? page.source === 'greptime_native_otlp'
            : page.totalElements <= page.candidateLimit) &&
          page.content.length === Math.min(10, Math.max(0, page.totalElements - page.pageIndex * 10))
        : page.content.length === 0 &&
          (page.state === 'unavailable'
            ? page.totalElements === null
            : page.totalElements !== null && page.totalElements > 500);
    if (!valid || new Set(page.content.map(serviceRowKey)).size !== page.content.length)
      ctx.addIssue({ code: 'custom', message: 'Contradictory performance page' });
  });
function serviceRowKey(row: z.output<typeof rowSchema>) {
  return (
    row.nodeId ??
    (row.identity ? undefined : row.entity?.id) ??
    JSON.stringify([row.identity?.serviceName, row.identity?.serviceNamespace, row.identity?.deploymentEnvironment])
  );
}
export type ServiceObservationRow = z.output<typeof rowSchema>;
