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

import type { MetricInventory } from './explore-metric-inventory';
import { inventoryCsv, type InventoryColumn } from './metric-inventory-columns';

export type InventoryNextPage = (after: string, signal: AbortSignal) => Promise<MetricInventory>;
export class InventoryExportTooLarge extends Error {}

export async function buildInventoryDownload(
  first: MetricInventory,
  next: InventoryNextPage,
  columns: InventoryColumn[],
  label: (id: InventoryColumn) => string,
  signal: AbortSignal
) {
  const chunks: BlobPart[] = ['\uFEFF'];
  let bytes = 3;
  let after = '';
  let page = first;
  while (true) {
    signal.throwIfAborted();
    if (JSON.stringify(page.context) !== JSON.stringify(first.context) || (page.truncated && !page.items.length))
      throw new Error('Invalid inventory continuation');
    const chunk = new Blob([
      after && page.items.length ? '\r\n' : '',
      inventoryCsv(page.items, columns, after ? undefined : label)
    ]);
    bytes += chunk.size;
    if (bytes > 64 * 1024 * 1024) throw new InventoryExportTooLarge();
    chunks.push(chunk);
    for (const item of page.items) {
      if (item.metricName <= after) throw new Error('Unordered inventory continuation');
      after = item.metricName;
    }
    if (!page.truncated) return new Blob(chunks, { type: 'text/csv;charset=utf-8' });
    page = await next(after, signal);
  }
}
