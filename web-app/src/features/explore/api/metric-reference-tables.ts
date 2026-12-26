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
import { apiMessageGet, apiMessagePost } from '@/core/http/api-message';
import { referenceTableName } from '@/shared/query-context/metric-reference-join';

const base = '/api/metrics/reference-tables';
const summary = z.object({
  name: referenceTableName,
  revision: z.uuid(),
  columns: z.array(z.string()).min(1),
  primaryKey: z.string(),
  rowCount: z.number().int().nonnegative()
});
const page = z.object({ items: z.array(summary), next: referenceTableName.nullable() });
export type ReferenceTable = z.infer<typeof summary>;
export type ReferenceImport = { name: string; primaryKey: string; revision: string | null; csv: string };

export async function referenceTablePage(after: string, signal: AbortSignal) {
  const path = after ? base + '?' + new URLSearchParams({ after }).toString() : base;
  return page.parse(await apiMessageGet(path, { signal }));
}

export async function referenceTable(name: string, signal: AbortSignal) {
  return summary.parse(await apiMessageGet(base + '/' + encodeURIComponent(name), { signal }));
}

export async function importReferenceTable(draft: ReferenceImport, signal: AbortSignal) {
  return summary.parse(await apiMessagePost(base, draft, { signal }));
}
