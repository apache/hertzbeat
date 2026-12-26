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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FrontendActivityFilters } from './frontend-activity-filters';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, args?: { value: string }) => (args ? key + ' ' + args.value : key) })
}));
afterEach(cleanup);

const facets = { journeys: ['shop'], operations: ['checkout'], views: ['/cart'] };
const selection = { journey: 'shop', operation: 'checkout', view: '/cart' };

it('selects a named journey beyond the returned options and clears its dependent filters', async () => {
  const select = vi.fn();
  render(<FrontendActivityFilters selection={selection} facets={facets} select={select} />);
  const box = screen.getByRole('combobox', { name: 'services.frontendActivity.journey' });
  fireEvent.mouseDown(box);
  fireEvent.change(box, { target: { value: 'Paiement confirmé' } });
  fireEvent.click(await screen.findByText('services.frontendActivity.exact Paiement confirmé'));
  expect(select).toHaveBeenCalledWith({ journey: 'Paiement confirmé' });
});

it('keeps an exact page route selectable after the option list refreshes', async () => {
  const select = vi.fn();
  render(<FrontendActivityFilters selection={selection} facets={{ ...facets, views: [] }} select={select} />);
  const field = screen.getByRole('combobox', { name: 'services.frontendActivity.view' });
  fireEvent.mouseDown(field);
  fireEvent.change(field, { target: { value: '/cart' } });
  const selected = await screen.findByRole('option', { name: '/cart' });
  expect(selected).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByText('services.frontendActivity.exact /cart')).toBeNull();
  fireEvent.change(field, { target: { value: '/cart?order=123' } });
  expect(screen.queryByText('services.frontendActivity.exact /cart?order=123')).toBeNull();
});
