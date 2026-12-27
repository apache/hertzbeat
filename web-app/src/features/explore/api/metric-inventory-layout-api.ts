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
import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import { MAX_LOG_COLUMN_WIDTH, MIN_LOG_COLUMN_WIDTH } from '@/platform/perses';
import { inventoryColumns, type InventoryPreferences } from '../model/metric-inventory-columns';

const path = '/api/metrics/layout/catalog/columns';
const column = z.enum(inventoryColumns);
const width = z.number().int().min(MIN_LOG_COLUMN_WIDTH).max(MAX_LOG_COLUMN_WIDTH);
const layout = z.object({
  visible: z
    .array(column)
    .min(1)
    .max(inventoryColumns.length)
    .refine(ids => ids.includes('metricName') && new Set(ids).size === ids.length),
  widths: z.partialRecord(column, width)
});
const document = z.object({ revision: z.uuid(), layout });
export type InventoryDocument = z.infer<typeof document>;

export async function loadInventoryColumns(signal?: AbortSignal) {
  return document.nullable().parse(await apiMessageGet(path, { signal: signal ?? null }));
}

export async function saveInventoryColumns(
  revision: string | null,
  preferences: InventoryPreferences,
  signal?: AbortSignal
) {
  const saved = document.parse(
    await apiMessagePut(path, { revision, layout: preferences }, { signal: signal ?? null })
  );
  if (
    saved.revision === revision ||
    saved.layout.visible.join() !== preferences.visible.join() ||
    inventoryColumns.some(id => saved.layout.widths[id] !== preferences.widths[id])
  ) {
    throw new Error('Unexpected metric inventory layout response');
  }
  return saved;
}
