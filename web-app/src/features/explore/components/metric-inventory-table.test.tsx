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

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { saveBrowserDownload } from '@/shared/browser-download';
import type { MetricInventoryViewModel } from '../model/explore-metric-inventory';
import { inventoryCsv, type InventoryLayout } from '../model/metric-inventory-columns';
import { MetricInventoryTable } from './metric-inventory-table';

vi.mock('@/shared/browser-download', async original => ({
  ...(await original<typeof import('@/shared/browser-download')>()),
  saveBrowserDownload: vi.fn()
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const layout: InventoryLayout = {
  visible: ['description', 'metricName', 'declaredUnit', 'sampleUnit', 'lastSampleAt'],
  widths: {},
  locked: false,
  failed: false,
  retry: vi.fn(),
  toggle: vi.fn(),
  resize: vi.fn(),
  reorder: vi.fn(),
  reset: vi.fn()
};
const data: NonNullable<MetricInventoryViewModel['data']> = {
  context: null,
  source: 'greptime-inventory',
  limit: 100,
  truncated: false,
  items: [
    {
      metricName: 'duration_bucket',
      family: null,
      lastSampleAt: 0,
      metadata: {
        state: 'available',
        source: 'opentelemetry',
        quality: null,
        originalName: null,
        declaredType: 'histogram',
        declaredUnit: 's',
        temporality: null,
        description: '=latency, "raw"\nsecond line',
        sampleRole: 'unknown',
        sampleUnit: null
      }
    },
    { metricName: 'old', family: null }
  ]
};
const model: MetricInventoryViewModel = { data, state: 'ready', search: '', retry: vi.fn(), setSearch: vi.fn() };

it('uses only the visible metadata fields in display order and keeps absent times and sample units empty in CSV', async () => {
  const inspect = vi.fn();
  render(<MetricInventoryTable {...{ model, layout, inspect }} next={vi.fn()} />);
  const columns = screen.getByRole('button', { name: 'explore.metricInventory.columns' });
  fireEvent.click(columns);
  expect(columns).toHaveAttribute('aria-expanded', 'true');
  const choices = screen.getByRole('group', { name: 'explore.metricInventory.columns' });
  expect(within(choices).getByRole('checkbox', { name: 'explore.metricInventory.fields.metricName' })).toBeDisabled();
  fireEvent.click(columns);
  const table = screen.getByRole('table');
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map(h => h.getAttribute('data-column-id'))
  ).toEqual(layout.visible);
  expect(within(table).getAllByRole('row')[1]?.querySelector('time')).toHaveAttribute(
    'datetime',
    '1970-01-01T00:00:00.000Z'
  );
  expect(within(table).getAllByRole('row')[2]?.querySelector('time')).toBeNull();
  fireEvent.click(within(table).getByRole('button', { name: 'duration_bucket' }));
  expect(inspect).toHaveBeenCalledWith('duration_bucket');
  expect(inventoryCsv(data.items, layout.visible, id => id)).toBe(
    [
      '"description","metricName","declaredUnit","sampleUnit","lastSampleAt"',
      '"\'=latency, ""raw""\nsecond line","duration_bucket","s","","1970-01-01T00:00:00.000Z"',
      '"","old","","",""'
    ].join('\r\n')
  );
  fireEvent.click(screen.getByRole('button', { name: 'explore.metricInventory.download' }));
  await waitFor(() =>
    expect(saveBrowserDownload).toHaveBeenCalledWith(expect.objectContaining({ filename: 'metric-catalog.csv' }))
  );
});

it.each(['loading', 'permission', 'error'] as const)('hides cached rows and disables export while %s', state => {
  render(<MetricInventoryTable model={{ ...model, state }} layout={layout} inspect={vi.fn()} next={vi.fn()} />);
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getByRole('button', { name: 'explore.metricInventory.download' })).toBeDisabled();
});

it('requests the remaining page before offering a complete catalog CSV', async () => {
  const next = vi.fn().mockResolvedValue({ ...data, items: [{ metricName: 'z', family: null }] });
  render(
    <MetricInventoryTable
      model={{ ...model, data: { ...data, truncated: true } }}
      layout={layout}
      inspect={vi.fn()}
      next={next}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'explore.metricInventory.download' }));
  await waitFor(() =>
    expect(saveBrowserDownload).toHaveBeenCalledWith(expect.objectContaining({ filename: 'metric-catalog.csv' }))
  );
  expect(next).toHaveBeenCalledWith('old', expect.any(AbortSignal));
});

it('keeps partial and repeated pages out of the downloaded CSV', async () => {
  const next = vi.fn().mockResolvedValue(data);
  render(
    <MetricInventoryTable
      model={{ ...model, data: { ...data, truncated: true } }}
      layout={layout}
      inspect={vi.fn()}
      next={next}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'explore.metricInventory.download' }));
  await screen.findByRole('alert');
  expect(saveBrowserDownload).not.toHaveBeenCalled();
});
