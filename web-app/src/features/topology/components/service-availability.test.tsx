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

import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { expect, it } from 'vitest';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { ServiceContext } from '../model/service-context';
import type { ServiceTrendScope } from '../model/service-trend';
import { ServiceAvailability } from './service-availability';

const context: ServiceContext = {
  settings: { revision: 1, targetBasisPoints: 9900, windowDays: 1, componentId: null },
  componentName: null,
  deployments: [],
  monitoring: null,
  versions: [],
  failures: [],
  incidents: [],
  objectiveRequests: { total: 1, errors: 0 },
  additionalObjectives: [
    { target: { windowDays: 90, targetBasisPoints: 6000 }, evidence: { objectiveRequests: { total: 4, errors: 2 } } }
  ]
};
const scope: ServiceTrendScope = {
  window: { from: 10, to: 90 * 86_400_000 },
  zone: 'UTC',
  source: {
    id: 'checkout',
    entityId: null,
    entityName: 'checkout',
    entityType: 'service',
    namespace: 'shop',
    environment: 'prod',
    health: 'unknown',
    focus: true,
    evidenceBadges: [],
    redMetrics: {
      requestRatePerSecond: null,
      requestCount: null,
      errorRate: null,
      errorCount: null,
      latencyP95Ms: null,
      latencyAvgMs: null
    }
  }
};

it('shows the rate and attainment for the selected rolling window in the summary', async () => {
  await initializeI18n();
  await loadLocale('en-US');
  const { container } = render(
    <I18nextProvider i18n={i18n}>
      <ServiceAvailability data={context} scope={scope} />
    </I18nextProvider>
  );
  const summary = container.querySelector('summary')!;
  const badge = summary.querySelector('span');
  fireEvent.click(summary);
  expect(badge).toHaveTextContent('100%');

  fireEvent.click(screen.getByRole('radio', { name: i18n.t('serviceMap.context.days', { count: 90 }) }));
  expect(badge).toHaveTextContent('50%');
  expect(badge).toHaveAttribute('data-missed', 'true');

  fireEvent.click(screen.getByRole('radio', { name: i18n.t('serviceMap.context.days', { count: 1 }) }));
  expect(badge).toHaveTextContent('100%');
  expect(badge).toHaveAttribute('data-missed', 'false');
});
