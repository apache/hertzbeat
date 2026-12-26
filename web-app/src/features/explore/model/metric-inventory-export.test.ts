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

import { expect, it, vi } from 'vitest';
import type { MetricInventory } from './explore-metric-inventory';
import { buildInventoryDownload, InventoryExportTooLarge } from './metric-inventory-export';

const first: MetricInventory = {
  context: null,
  items: [{ metricName: 'a', family: null }],
  source: 'greptime-inventory',
  limit: 100,
  truncated: false
};

it('counts the UTF-8 BOM in the size limit before requesting another page', async () => {
  const next = vi.fn();
  const signal = new AbortController().signal;
  const size = vi.spyOn(Blob.prototype, 'size', 'get');
  try {
    size.mockReturnValue(64 * 1024 * 1024 - 3);
    await expect(buildInventoryDownload(first, next, ['metricName'], id => id, signal)).resolves.toBeInstanceOf(Blob);
    size.mockReturnValue(64 * 1024 * 1024 - 2);
    const exportRows = buildInventoryDownload({ ...first, truncated: true }, next, ['metricName'], id => id, signal);
    await expect(exportRows).rejects.toBeInstanceOf(InventoryExportTooLarge);
    expect(next).not.toHaveBeenCalled();
  } finally {
    size.mockRestore();
  }
});

it('discards a continuation that finishes after the export was cancelled', async () => {
  const controller = new AbortController();
  const next = vi.fn(() => {
    controller.abort();
    return Promise.resolve({ ...first, items: [{ metricName: 'b', family: null }] });
  });
  const exportRows = buildInventoryDownload(
    { ...first, truncated: true },
    next,
    ['metricName'],
    id => id,
    controller.signal
  );
  await expect(exportRows).rejects.toMatchObject({ name: 'AbortError' });
  expect(next).toHaveBeenCalledExactlyOnceWith('a', controller.signal);
});
