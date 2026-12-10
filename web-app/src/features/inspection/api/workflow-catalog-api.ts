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
import type { WorkflowCatalogItem } from '../model/workflow-contract';
import { apiMessageGet } from '@/core/http/api-message';

const item: z.ZodType<WorkflowCatalogItem> = z.object({
  id: z.string().uuid(),
  name: z.string(),
  draftVersion: z.number().int(),
  publishedVersion: z.number().int(),
  scope: z.object({ origins: z.array(z.string()), references: z.number().int().nonnegative() }),
  recentRun: z
    .object({
      id: z.string().uuid(),
      status: z.string(),
      createdAt: z.number(),
      finishedAt: z.number().nullable(),
      checkOutcome: z.enum(['PASSED', 'FAILED', 'INCOMPLETE', 'NOT_RECORDED', 'UNAVAILABLE'])
    })
    .nullable(),
  schedule: z.object({ enabled: z.boolean(), intervalMs: z.number(), nextFireAt: z.number().nullable() }).nullable()
});
const response = z.object({
  catalog: z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int(),
    size: z.number().int()
  }),
  dispatchEnabled: z.boolean()
});
export async function loadWorkflowCatalog(page: number, size: number, search: string) {
  const query = new URLSearchParams({ page: String(page), size: String(size), search });
  return response.parse(await apiMessageGet(`/api/inspection-workflows/catalog?${query.toString()}`));
}
