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
import { apiMessageDelete, apiMessageGet, apiMessagePost } from '@/core/http/api-message';

const base = '/api/metrics/derived';
const definition = z.object({ a: z.string(), b: z.string().nullable(), formula: z.string() });
const entry = z.object({ name: z.string(), revision: z.uuid(), definition });
const page = z.object({ items: z.array(entry), next: z.string().nullable() });
export type DerivedMetricEntry = z.infer<typeof entry>;
export type DerivedMetricDraft = Omit<DerivedMetricEntry, 'revision'> & { revision: string | null };

export async function readDerivedMetrics(after: string, signal: AbortSignal) {
  return page.parse(
    await apiMessageGet(after ? base + '?' + new URLSearchParams({ after }).toString() : base, { signal })
  );
}

export async function writeDerivedMetric(draft: DerivedMetricDraft) {
  return entry.parse(await apiMessagePost(base, draft));
}

export async function removeDerivedMetric(metric: DerivedMetricEntry) {
  await apiMessageDelete(
    base + '/' + encodeURIComponent(metric.name) + '?' + new URLSearchParams({ revision: metric.revision }).toString()
  );
}
