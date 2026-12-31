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
import { afterEach, expect, it, vi } from 'vitest';
import { i18n, initializeI18n } from '@/core/i18n/i18n';
import { I18nextProvider } from 'react-i18next';
import { parseHertzBeatDashboardDocument } from '@/platform/perses';
import fixture from '@/platform/perses/model/fixtures/supported-dashboard.json';
import {
  buildDashboardViewPath,
  readDashboardViewQuery,
  selectDashboardViewPath
} from '../model/signal-dashboard-view-query';
import { dashboardPanelWindowLimit } from '../model/dashboard-panel-window';
import { formatMetricWindowLimit, metricDayMs } from '@/shared/time/metric-calendar-range';
import { DashboardPanelRuntime } from './dashboard-panel-runtime';

vi.mock('@/features/topology', () => ({ EmbeddedServiceMap: () => <div>map-request</div> }));
afterEach(cleanup);

it('keeps a map panel within its original history when a calendar panel opens a longer board', async () => {
  await initializeI18n();
  const panel = structuredClone(parseHertzBeatDashboardDocument(fixture).spec.panels.jvm!);
  panel.spec.plugin = { kind: 'HertzBeatServiceMap', spec: { version: 1, sourceKind: 'otlp-trace-call' } };
  panel.spec.queries = [];
  const props = {
    enabled: true,
    panel,
    panelId: 'map',
    variables: [],
    variableValues: {},
    refreshRevision: 0,
    timeWindow: { from: 60000, to: 60000 + 31 * 86400000 },
    messages: {
      loading: 'Loading',
      inactive: 'Inactive',
      empty: 'Empty',
      truncated: 'Truncated',
      truncationUnknown: 'Unknown coverage',
      runtimeError: 'Failed',
      failures: {
        'perses.query.invalid': 'Invalid',
        'perses.query.permission': 'Forbidden',
        'perses.query.overloaded': 'Capacity',
        'perses.query.unavailable': 'Unavailable',
        'perses.query.contract': 'Contract'
      }
    }
  };
  const view = render(
    <I18nextProvider i18n={i18n}>
      <DashboardPanelRuntime {...props} />
    </I18nextProvider>
  );
  expect(await screen.findByRole('status')).toHaveTextContent(i18n.t('exploreMetric.panelWindowDays', { count: 30 }));
  expect(screen.queryByText('map-request')).toBeNull();
  const original = parseHertzBeatDashboardDocument(fixture).spec.panels.jvm!;
  view.rerender(
    <I18nextProvider i18n={i18n}>
      <DashboardPanelRuntime {...props} panel={original} />
    </I18nextProvider>
  );
  expect(screen.getByRole('status')).toHaveTextContent(
    i18n.t('exploreMetric.windowLimit', { duration: formatMetricWindowLimit(metricDayMs, i18n.language) })
  );
  view.rerender(
    <I18nextProvider i18n={i18n}>
      <DashboardPanelRuntime {...props} enabled={false} />
    </I18nextProvider>
  );
  expect(screen.getByText('Inactive')).toBeVisible();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('preserves a calendar handoff through the unsaved draft URL and the assigned dashboard key', () => {
  const window = { from: 60000, to: 60000 + 31 * 86400000 };
  const draft = buildDashboardViewPath(undefined, {}, 'UTC', { window });
  const params = new URLSearchParams(draft.split('?')[1]);
  expect(readDashboardViewQuery(params)).toMatchObject({ valid: true, window });
  const saved = selectDashboardViewPath(params, 'calendar-board');
  expect(readDashboardViewQuery(new URLSearchParams(saved.split('?')[1]))).toMatchObject({
    key: 'calendar-board',
    valid: true,
    window
  });
});

it('uses the smallest query budget and formats partial days without rounding up', () => {
  const panel = structuredClone(parseHertzBeatDashboardDocument(fixture).spec.panels.jvm!);
  const entry = panel.spec.queries[0]!;
  const original = structuredClone(entry);
  const query = entry.spec.plugin.spec.query;
  if (query.signal !== 'metrics' || query.queryKind !== 'time-series') throw new Error('Expected JVM series');
  query.metric.temporalAggregation =
    'rollup_v2:' + JSON.stringify({ mode: 'fixed', aggregation: 'avg', intervalSeconds: 600 });
  const maximum = dashboardPanelWindowLimit(panel);
  expect(maximum).toBe(1199 * 600_000);
  expect(formatMetricWindowLimit(maximum, 'en-US')).toMatch(/^8 days 7 hr 50 min$/);
  panel.spec.queries.push(original);
  expect(dashboardPanelWindowLimit(panel)).toBe(metricDayMs);
});
