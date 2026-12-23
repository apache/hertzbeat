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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { ServiceContext } from '../model/service-context';
import type { ServiceTrendScope } from '../model/service-trend';
import { ServiceContextSection } from './service-context';

describe('ServiceContextSection', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(cleanup);

  it('keeps failed calls out of supplementary context and leaves settings available', () => {
    const edit = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <ServiceContextSection data={context} scope={scope} edit={edit} />
      </I18nextProvider>
    );

    expect(screen.queryByText(i18n.t('serviceMap.context.failedOps'))).not.toBeInTheDocument();
    expect(screen.getByText(i18n.t('serviceMap.context.deployments'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('serviceMap.context.settings') }));
    expect(edit).toHaveBeenCalledOnce();
  });

  it('groups no-record deployment, objective, and incident evidence together', () => {
    renderSection({ ...context, deployments: [], incidents: [] });

    const more = screen.getByText(i18n.t('serviceMap.context.supplementary')).closest('details')!;
    expect(more).toHaveTextContent(i18n.t('serviceMap.context.deployments'));
    expect(more).toHaveTextContent(i18n.t('serviceMap.context.slo'));
    expect(more).toHaveTextContent(i18n.t('serviceMap.context.incidents'));
    expect(more).not.toHaveTextContent(i18n.t('serviceMap.context.versions'));
  });

  it('shows matching deployment and active incident evidence directly', () => {
    renderSection({
      ...context,
      incidents: [{ id: '1', name: 'Payment timeouts', state: 0, startTime: 1_500, endTime: null }]
    });

    const more = screen.getByText(i18n.t('serviceMap.context.supplementary')).closest('details')!;
    expect(more).not.toHaveTextContent(i18n.t('serviceMap.context.deployments'));
    expect(more).not.toHaveTextContent(i18n.t('serviceMap.context.incidents'));
    expect(more).toHaveTextContent(i18n.t('serviceMap.context.slo'));
  });

  it('keeps an unreported version accessible in supplementary context', () => {
    renderSection({ ...context, versions: [] });
    const more = screen.getByText(i18n.t('serviceMap.context.supplementary')).closest('details');
    expect(more).toContainElement(screen.getByText(i18n.t('serviceMap.context.versions')));
    expect(more).toHaveTextContent(i18n.t('serviceMap.context.noVersions'));
  });

  it('omits the supplementary group when every context row carries signal', () => {
    renderSection({
      ...context,
      settings: { ...context.settings, targetBasisPoints: 9_900, windowDays: 30 },
      incidents: [incident(0)]
    });

    expect(screen.queryByText(i18n.t('serviceMap.context.supplementary'))).not.toBeInTheDocument();
    expect(screen.getByText(i18n.t('serviceMap.context.deployments'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('serviceMap.context.slo'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('serviceMap.context.incidents'))).toBeInTheDocument();
  });

  it('groups a resolved incident because no incident is still open', () => {
    renderSection({ ...context, incidents: [incident(3)] });

    expect(screen.getByText(i18n.t('serviceMap.context.supplementary')).closest('details')).toHaveTextContent(
      i18n.t('serviceMap.context.incidents')
    );
  });

  it('keeps the unavailable status component copy reachable inside the group', () => {
    renderSection({
      ...context,
      incidents: [],
      componentName: null,
      settings: { ...context.settings, componentId: '7' }
    });

    expect(screen.getByText(i18n.t('serviceMap.context.supplementary')).closest('details')).toHaveTextContent(
      i18n.t('common.unavailable')
    );
  });

  it('exposes a focusable disclosure for supplementary context', () => {
    renderSection({ ...context, deployments: [], incidents: [] });

    const summary = screen.getByText(i18n.t('serviceMap.context.supplementary')).closest('summary')!;
    summary.focus();
    expect(summary).toHaveFocus();
    fireEvent.click(summary);
    expect(summary.parentElement).toHaveAttribute('open');
  });
});

function renderSection(data: ServiceContext) {
  return render(
    <I18nextProvider i18n={i18n}>
      <ServiceContextSection data={data} scope={scope} edit={() => undefined} />
    </I18nextProvider>
  );
}

function incident(state: number) {
  return { id: '1', name: 'Payment timeouts', state, startTime: 1_500, endTime: state === 3 ? 2_000 : null };
}

const context: ServiceContext = {
  settings: { revision: 1, targetBasisPoints: null, windowDays: null, componentId: null },
  componentName: null,
  deployments: [{ time: 1_500, version: '3.1.0', logUid: null }],
  monitoring: null,
  versions: [{ version: '3.1.0', firstSeen: 1_000, lastSeen: 2_000 }],
  failures: [
    {
      operation: 'Charge request received.',
      kind: 'SPAN_KIND_SERVER',
      occurrences: 2,
      traceId: 'trace-1',
      spanId: 'span-1',
      seenAt: 1_500
    }
  ],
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
