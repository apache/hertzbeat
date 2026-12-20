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

import { serializeCsv } from '@/shared/browser-download';
import type { MetricInventory } from './explore-metric-inventory';

export const inventoryColumns = [
  'metricName',
  'source',
  'declaredType',
  'declaredUnit',
  'lastSampleAt',
  'description',
  'originalName',
  'temporality',
  'sampleUnit',
  'lastReceivedAt',
  'lastQueriedAt'
] as const;
export type InventoryColumn = (typeof inventoryColumns)[number];
export type InventoryPreferences = {
  visible: InventoryColumn[];
  widths: Partial<Record<InventoryColumn, number>>;
};
export type InventoryLayout = InventoryPreferences & {
  locked: boolean;
  failed: boolean;
  retry: () => void;
  toggle: (id: InventoryColumn) => void;
  reorder: (columns: InventoryColumn[]) => void;
  resize: (id: InventoryColumn, width: number) => void;
  reset: () => void;
};
export type InventoryItem = MetricInventory['items'][number];
const defaultInventoryColumns = inventoryColumns.slice(0, 5);
export const defaultInventoryLayout: InventoryPreferences = { visible: defaultInventoryColumns, widths: {} };

export function inventoryValue(item: InventoryItem, column: InventoryColumn): string | null {
  if (column === 'metricName') return item.metricName;
  if (column === 'lastSampleAt' || column === 'lastReceivedAt' || column === 'lastQueriedAt') {
    const at = column === 'lastSampleAt' ? item.lastSampleAt : item.activity?.[column];
    return at == null ? null : new Date(at).toISOString();
  }
  return item.metadata?.state === 'available' ? item.metadata[column] || null : null;
}

export function inventoryCsv(
  items: InventoryItem[],
  columns: InventoryColumn[],
  label?: (id: InventoryColumn) => string
) {
  const rows = items.map(item => columns.map(id => inventoryValue(item, id)));
  if (label) rows.unshift(columns.map(label));
  return serializeCsv(rows);
}
