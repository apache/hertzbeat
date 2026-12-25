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

import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { ReceiptCatalogActionsView } from '../model/receipt-catalog-actions-model';
import { ReceiptCatalogActions } from './receipt-catalog-actions';

const view: ReceiptCatalogActionsView = {
  scope: {
    start: 1_700_000_000_000,
    end: 1_700_000_120_000,
    serviceName: 'checkout',
    serviceNamespace: 'commerce',
    environment: 'production'
  },
  timeZone: 'Asia/Shanghai',
  observation: '/observability/services?observed=true&serviceName=checkout',
  directory: '/entities?environment=production',
  review: false
};

describe('ReceiptCatalogActions', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(cleanup);

  it('carries the detected deployment and original time window into the entity link', () => {
    renderView({ ...view, entityId: 42 });
    const link = screen.getByRole('link', { name: i18n.t('services.entity') });
    const target = new URL(link.getAttribute('href')!, 'https://hertzbeat.local');
    expect(target.pathname).toBe('/entities/42');
    expect(Object.fromEntries(target.searchParams)).toMatchObject({
      deployment: 'observed',
      serviceName: 'checkout',
      serviceNamespace: 'commerce',
      environment: 'production',
      start: String(view.scope.start),
      end: String(view.scope.end),
      timeZone: 'Asia/Shanghai'
    });
  });

  it('routes reviewed observations to manual inspection instead of offering registration', () => {
    renderView({ ...view, review: true });
    expect(screen.getByRole('link', { name: i18n.t('catalogIntake.review') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: i18n.t('entityRegistration.action') })).not.toBeInTheDocument();
  });

  it('renders the registration control only when its controller exposes one', () => {
    const open = vi.fn();
    renderView({ ...view, registration: { open } });
    screen.getByRole('button', { name: i18n.t('entityRegistration.action') }).click();
    expect(open).toHaveBeenCalledOnce();
  });
});

function renderView(actions: ReceiptCatalogActionsView) {
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <ReceiptCatalogActions view={actions} />
      </MemoryRouter>
    </I18nextProvider>
  );
}
