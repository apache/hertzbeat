/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { metricReferenceJoin } from '@/shared/query-context/metric-reference-join';
import { logFacetFieldSchema } from '@/shared/log-field';

const workspaceKeys = new Set(['workspace_id', 'workspace.id', 'hertzbeat_workspace_id', 'hertzbeat.workspace_id']);
export function referenceLogField(id: string) {
  const split = id.indexOf(':');
  const key = id.slice(split + 1);
  return !workspaceKeys.has(key) && logFacetFieldSchema.safeParse({ id, key, source: id.slice(0, split) }).success;
}

const reference = metricReferenceJoin.pick({ table: true, column: true });
const draft = z
  .object({
    version: z.literal(2),
    mainField: z.string().refine(referenceLogField),
    operator: z.enum(['in', 'not_in']),
    reference: reference.extend({
      table: reference.shape.table.or(z.literal('')),
      column: reference.shape.column.or(z.literal(''))
    })
  })
  .strict();
export const referenceFilter = draft.extend({ reference });
export type LogReferenceFilter = z.infer<typeof referenceFilter>;

export function defaultLogReference(): LogReferenceFilter {
  return { version: 2, mainField: 'builtin:serviceName', operator: 'in', reference: { table: '', column: '' } };
}

export function readDraftReference(raw: string | undefined) {
  if (raw === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && 'version' in value && value.version === 2) {
      return draft.safeParse(value).data ?? defaultLogReference();
    }
  } catch {
    return undefined;
  }
  return undefined;
}
