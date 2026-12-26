/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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
import { MemoryRouter } from 'react-router-dom';
import type { TFunction } from 'i18next';
import { retainedConsole } from '../api/incident-graph-replay';
import type { IncidentMetricQuery } from '../model/incident-metric-query';
import { metricResultState } from '../model/explore-signal-model';
import { DeclaringMetricResult } from './declare-metric-incident';
import { MetricChartActions } from '../components/metric-chart-actions';

const user = vi.hoisted((): { workspace: string | null; save: ReturnType<typeof vi.fn> } => ({
  workspace: 'north',
  save: vi.fn()
}));
vi.mock('../controller/use-metric-incidents', () => ({
  useIncidentWorkspace: () => user.workspace,
  useDeclareIncident: () => ({ mutate: user.save, isPending: false, isError: false })
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
vi.mock('../components/metric-result', () => ({
  MetricResult: ({ openIncident }: { openIncident?: () => void }) =>
    openIncident ? <MetricChartActions onDeclare={openIncident} /> : null
}));
afterEach(() => {
  cleanup();
  user.workspace = 'north';
  user.save.mockClear();
});

const query: IncidentMetricQuery = {
  signal: 'metrics',
  query: 'orders',
  timeRange: 'last-1h',
  start: 1000,
  end: 2000,
  timeZone: 'UTC'
};
const read = {
  params: { start: '1000', end: '2000', query: 'orders' },
  datasource: 'greptime-promql',
  queryMode: 'range',
  query: 'orders',
  frames: [
    {
      schema: {
        labels: { team: 'harbor' },
        fields: [
          { name: 't', type: 'time' as const, unit: null },
          { name: 'v', type: 'number' as const, unit: '{item}' }
        ],
        meta: null
      },
      data: [
        [1000, '-1'],
        [2000, '0']
      ]
    }
  ]
};

const data = { ...retainedConsole(read), incidentReads: [read] };
const chart = (canDeclare: boolean, result = data) => (
  <MemoryRouter>
    <DeclaringMetricResult
      canDeclare={canDeclare}
      data={result}
      state={metricResultState(result)}
      retry={() => Promise.resolve()}
      query={query}
      timeWindow={{ from: query.start, to: query.end }}
      revision={1}
      t={((key: string) => key) as TFunction}
    />
  </MemoryRouter>
);
it('requires admin access, a submitted query and actual measured data', () => {
  const page = render(chart(false));
  expect(screen.queryByRole('button')).toBeNull();
  user.workspace = null;
  page.rerender(chart(true));
  expect(screen.queryByRole('button')).toBeNull();
  user.workspace = 'north';
  page.rerender(chart(true, { ...data, incidentReads: [] }));
  expect(screen.queryByRole('button')).toBeNull();
  page.rerender(chart(true, { ...data, results: null }));
  expect(screen.queryByRole('button')).toBeNull();
});
it('dismisses the chart tools on Escape and prevents declaring stale data after a draft edit', async () => {
  const page = render(chart(true));
  const trigger = screen.getByRole('button', { name: 'explore.metricComposition.chartActions' });
  fireEvent.click(trigger);
  const action = await screen.findByRole('button', { name: 'incident.declare' });
  fireEvent.keyDown(action, { key: 'Escape' });
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('button', { name: 'incident.declare' }));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  page.rerender(chart(false));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(user.save).not.toHaveBeenCalled();
});
