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

import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { ServiceContext } from '../model/service-context';
import type { ServiceTrendScope } from '../model/service-trend';
import { ServiceFailureEvidence } from './service-failure-evidence';

describe('ServiceFailureEvidence', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(cleanup);

  it('opens failed calls and links each one to its exact span', () => {
    const { container } = renderEvidence({ ...context, failures: [failure] });

    expect(container.querySelector('details')).toHaveAttribute('open');
    expect(screen.getByText(failure.operation)).toBeInTheDocument();
    const link = screen.getByRole<HTMLAnchorElement>('link', { name: i18n.t('explore.perses.openTraceAction') });
    const params = new URL(link.href).searchParams;
    expect(params.get('traceId')).toBe(failure.traceId);
    expect(params.get('spanId')).toBe(failure.spanId);
  });

  it('names an empty window without presenting it as a read failure', () => {
    renderEvidence({ ...context, failures: [] });

    expect(screen.getByText(i18n.t('serviceMap.context.noFailures'))).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

function renderEvidence(data: ServiceContext) {
  return render(
    <I18nextProvider i18n={i18n}>
      <ServiceFailureEvidence data={data} scope={scope} />
    </I18nextProvider>
  );
}

const failure = {
  operation: 'Charge request received.',
  kind: 'SPAN_KIND_SERVER',
  occurrences: 2,
  traceId: 'a'.repeat(32),
  spanId: 'b'.repeat(16),
  seenAt: 1_500
};
const context: ServiceContext = {
  settings: { revision: 1, targetBasisPoints: null, windowDays: null, componentId: null },
  componentName: null,
  deployments: [],
  monitoring: null,
  versions: [],
  failures: [failure],
  incidents: [],
  objectiveRequests: null
};
const scope: ServiceTrendScope = {
  window: { from: 1_000, to: 2_000 },
  zone: 'UTC',
  source: {
    id: 'payment',
    entityId: 1,
    entityName: 'payment',
    entityType: 'service',
    namespace: 'shop',
    environment: 'prod',
    health: 'unknown',
    focus: true,
    evidenceBadges: [],
    observation: {
      name: 'payment',
      namespace: 'shop',
      environment: 'prod',
      profile: {
        technology: 'grpc',
        team: null,
        application: null,
        health: null,
        healthSource: null,
        evaluatedAt: null
      }
    },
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
