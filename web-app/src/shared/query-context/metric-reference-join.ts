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

import { z } from 'zod';

export const referenceTableName = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u);
const dimension = z
  .string()
  .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/u)
  .refine(name => !name.startsWith('__') && name !== 'hertzbeat_workspace_id');
export const metricReferenceJoin = z
  .object({
    table: referenceTableName,
    type: z.enum(['left', 'inner']),
    field: dimension,
    column: dimension,
    columns: z
      .array(dimension)
      .min(1)
      .max(200)
      .refine(columns => new Set(columns).size === columns.length)
  })
  .strict();
export type MetricReferenceJoin = z.infer<typeof metricReferenceJoin>;
export const metricReferenceContext = {
  referenceJoin: metricReferenceJoin.optional(),
  referenceRevision: z.uuid().optional()
};

export function validReferenceGrouping(join: MetricReferenceJoin | undefined, groupBy?: string) {
  if (!join) return true;
  const groups = new Set(groupBy?.split(',').map(value => value.trim()));
  return (
    groups.has(join.field) &&
    join.columns.every(name => !groups.has(name) || (name === join.field && name === join.column))
  );
}

export function matchesMetricReference(
  join: MetricReferenceJoin | undefined,
  context: {
    referenceJoin?: MetricReferenceJoin | undefined;
    referenceRevision?: string | undefined;
  } | null
) {
  const applied = context?.referenceJoin;
  if (!join) return !applied && !context?.referenceRevision;
  return Boolean(
    applied &&
    context?.referenceRevision &&
    (['table', 'type', 'field', 'column'] as const).every(key => join[key] === applied[key]) &&
    join.columns.length === applied.columns.length &&
    join.columns.every((name, index) => name === applied.columns[index])
  );
}

export function appliedReferenceTable(
  context: { referenceJoin?: MetricReferenceJoin | undefined; referenceRevision?: string | undefined } | null
) {
  return context?.referenceJoin && context.referenceRevision
    ? { name: context.referenceJoin.table, revision: context.referenceRevision }
    : undefined;
}
