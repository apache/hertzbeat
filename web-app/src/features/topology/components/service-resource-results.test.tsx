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

import { I18nextProvider } from 'react-i18next';
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { ResourceView } from '../model/dependency-trend';
import { externalPresentation } from './topology-canvas-test-fixtures';
import { ResourceResults } from './service-resource-results';

const scope = {
  source: externalPresentation().graph.nodes[0]!,
  window: { from: 1772500860000, to: 1772500920000 },
  zone: 'UTC'
};
const row = {
  resource: 'POST /charge',
  operation: 'POST /checkout',
  requests: 24,
  errors: 6,
  latencyP95Ms: 370,
  latencyP50Ms: 180,
  latencyP99Ms: 451,
  traceId: 'a'.repeat(32),
  spanId: 'b'.repeat(16),
  sampleTime: 1772500890000
};
function resourceView(): ResourceView {
  return {
    data: { rows: [row], hasNext: true, total: 19 },
    sort: 'errors',
    page: 1,
    select: vi.fn(),
    groupBy: 'resource',
    failure: undefined
  };
}
beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);

describe('service dependency resources', () => {
  it('orders from the first page, keeps sort while paging and links to the exact sample', () => {
    const view = resourceView();
    render(
      <I18nextProvider i18n={i18n}>
        <ResourceResults scope={scope} view={view} wide />
      </I18nextProvider>
    );
    const item = screen.getByRole('link', { name: row.resource });
    const link = new URL(item.getAttribute('href')!, 'https://hertzbeat.local');
    expect(link.searchParams.get('spanId')).toBe(row.spanId);
    expect(link.searchParams.get('traceId')).toBe(row.traceId);
    expect(screen.getByRole('columnheader', { name: i18n.t('serviceMap.resourceMeasures.errors') })).toHaveAttribute(
      'aria-sort',
      'descending'
    );
    fireEvent.click(screen.getByRole('button', { name: 'P99' }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('serviceMap.nextResources') }));
    expect(view.select).toHaveBeenNthCalledWith(1, 'p99', 0);
    expect(view.select).toHaveBeenNthCalledWith(2, 'errors', 2);
  });
  it('removes stale sample links and paging controls when a refresh fails', () => {
    const view = resourceView();
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <ResourceResults scope={scope} view={view} />
      </I18nextProvider>
    );
    expect(screen.getByRole('link')).toBeInTheDocument();
    rerender(
      <I18nextProvider i18n={i18n}>
        <ResourceResults scope={scope} view={{ ...view, failure: 'unavailable' }} />
      </I18nextProvider>
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
