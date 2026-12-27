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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiMessageError } from '@/core/http/api-message';
import { readDerivedMetrics, writeDerivedMetric } from '../api/derived-metric-api';
import { DerivedMetrics } from './derived-metrics';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../api/derived-metric-api', () => ({
  readDerivedMetrics: vi.fn(),
  writeDerivedMetric: vi.fn(),
  removeDerivedMetric: vi.fn()
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const item = {
  name: 'derived.queue',
  revision: 'bc499f74-a05a-4975-a41f-d3ce1f99dec9',
  definition: { a: 'queue_depth', b: null, formula: 'a' }
};

function openRegistry() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DerivedMetrics workspace="orders" select={vi.fn()} close={vi.fn()} />
    </QueryClientProvider>
  );
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'common.save' }));

it('keeps an invalid draft editable and resubmits the corrected formula', async () => {
  vi.mocked(readDerivedMetrics).mockResolvedValue({ items: [], next: null });
  vi.mocked(writeDerivedMetric)
    .mockRejectedValueOnce(new ApiMessageError('invalid_derived_metric', { status: 400 }))
    .mockResolvedValueOnce(item);
  openRegistry();
  fireEvent.click(await screen.findByRole('button', { name: 'explore.derivedMetrics.create' }));
  fireEvent.change(screen.getByRole('textbox', { name: /explore.derivedMetrics.name/ }), {
    target: { value: 'queue' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'explore.derivedMetrics.first' }), {
    target: { value: 'queue_depth' }
  });
  const formula = screen.getByRole('textbox', { name: 'explore.derivedMetrics.formula' });
  fireEvent.change(formula, { target: { value: 'abs(a)' } });
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('explore.derivedMetrics.failed');
  expect(screen.getByRole('alert').querySelector('button')).toBeNull();
  fireEvent.change(formula, { target: { value: 'a' } });
  save();
  await waitFor(() => expect(writeDerivedMetric).toHaveBeenCalledTimes(2));
  expect(vi.mocked(writeDerivedMetric).mock.calls[1]?.[0]).toEqual({ ...item, revision: null });
});

it('reloads the current revision explicitly after a conflicting edit', async () => {
  vi.mocked(readDerivedMetrics).mockResolvedValue({ items: [item], next: null });
  vi.mocked(writeDerivedMetric).mockRejectedValue(
    new ApiMessageError('derived_metric_revision_conflict', { status: 409 })
  );
  openRegistry();
  fireEvent.click(await screen.findByRole('button', { name: 'common.edit' }));
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('explore.derivedMetrics.conflict');
  const latest = {
    ...item,
    revision: '0ffc50cd-63ba-4907-a227-0d7458ae46c9',
    definition: { ...item.definition, formula: 'a + 4' }
  };
  vi.mocked(readDerivedMetrics).mockResolvedValue({ items: [latest], next: null });
  fireEvent.click(screen.getByRole('button', { name: 'common.refresh' }));
  expect(await screen.findByText('a + 4')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});
