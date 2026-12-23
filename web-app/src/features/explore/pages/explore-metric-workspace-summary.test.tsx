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
import { encodeMetricView } from '@/platform/perses';
import type { ExploreCurrentResultState, ExplorePageResultState } from '../model/explore-result-model';
import { parseExploreQuery } from '../model/explore-model';
import { MemoryRouter } from 'react-router-dom';
import type { ExploreQuery } from '../model/explore-query';
import { ExploreResultPanel } from './explore-result-panel';

vi.mock('react-i18next', async original => ({
  ...(await original<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } })
}));
vi.mock('@/platform/perses', async original => ({
  ...(await original<typeof import('@/platform/perses')>()),
  HertzBeatMetricTimeSeriesResult: () => <span>Trend</span>
}));
vi.mock('./metric-exemplar-evidence', () => ({ MetricExemplarEvidence: () => null }));

function Subject({
  query,
  result,
  openPath = vi.fn()
}: {
  query: ExploreQuery;
  result: ExplorePageResultState;
  openPath?: (path: string) => void;
}) {
  return (
    <MemoryRouter>
      <ExploreResultPanel
        query={query}
        result={result}
        openPath={openPath}
        onMetricViewChange={vi.fn()}
        retry={vi.fn()}
      />
    </MemoryRouter>
  );
}
function expectNoSummary() {
  expect(screen.queryByRole('table', { name: 'exploreMetric.summary.title' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /exploreMetric.summary.title/u })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'exploreInvestigation.actions.openLogs' })).not.toBeInTheDocument();
}
afterEach(cleanup);
const query = {
  signal: 'metrics' as const,
  timeRange: 'last-30m' as const,
  query: 'cpu',
  serviceName: 'checkout',
  environment: 'prod'
};
const evidence: Extract<ExploreCurrentResultState, { kind: 'metric' }> = {
  kind: 'metric',
  revision: 1,
  window: { from: 1000, to: 2000 },
  data: {
    context: null,
    query: 'executed_cpu',
    datasource: 'greptime',
    queryMode: 'range',
    results: null,
    stats: null,
    emptyStateReason: null,
    errorMessage: null
  },
  state: {
    kind: 'ready',
    series: [
      {
        key: 'cpu',
        refId: 'a',
        name: 'cpu',
        labels: { host: 'one' },
        points: [
          [1000, 0],
          [2000, 5]
        ]
      },
      { key: 'memory', refId: 'b', name: 'memory', labels: { host: 'two' }, points: [[1000, 10]] }
    ]
  }
};

it('shows only visible real series and opens current scoped Logs at the evidence window', () => {
  const openPath = vi.fn();
  render(
    <Subject
      query={{ ...query, metricView: encodeMetricView({ mode: 'chart', hidden: ['b'] }) }}
      result={evidence}
      openPath={openPath}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /exploreMetric.summary.title/u }));
  expect(screen.getByRole('table', { name: 'exploreMetric.summary.title' })).toBeInTheDocument();
  expect(screen.getByRole('rowheader', { name: '#1 A cpu host=one' })).toHaveTextContent('one');
  expect(screen.queryByRole('rowheader', { name: /memory/u })).not.toBeInTheDocument();
  expect(screen.getByRole('table', { name: 'exploreMetric.summary.title' })).toHaveTextContent('0');
  fireEvent.click(screen.getByRole('button', { name: 'exploreInvestigation.actions.openLogs' }));
  const path = openPath.mock.calls[0]![0] as string;
  expect(parseExploreQuery(new URLSearchParams(path.split('?')[1]))).toMatchObject({
    signal: 'logs',
    serviceName: 'checkout',
    environment: 'prod',
    start: 1000,
    end: 2000,
    query: undefined
  });
});

it.each(['refreshing', 'stale_error'] as const)(
  'retains real %s summary evidence while disabling log continuation',
  kind => {
    const result: ExplorePageResultState =
      kind === 'refreshing' ? { kind, evidence } : { kind, evidence, errorKind: 'transport_error' };
    render(<Subject query={query} result={result} openPath={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /exploreMetric.summary.title/u }));
    expect(screen.getByRole('table', { name: 'exploreMetric.summary.title' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'exploreInvestigation.actions.openLogs' })).not.toBeInTheDocument();
  }
);

it.each(['table', 'split', 'number', 'invalid', 'hidden'] as const)(
  'does not invent a chart summary for %s display',
  mode => {
    const metricView =
      mode === 'invalid'
        ? 'invalid'
        : encodeMetricView({ mode: mode === 'hidden' ? 'chart' : mode, hidden: mode === 'hidden' ? ['a', 'b'] : [] });
    render(<Subject query={{ ...query, metricView }} result={evidence} openPath={vi.fn()} />);
    expectNoSummary();
  }
);

const suppressed: ExplorePageResultState[] = [
  { kind: 'loading' },
  { kind: 'permission' },
  { kind: 'invalid' },
  { kind: 'contract_error' },
  { kind: 'stale_error', errorKind: 'permission', evidence },
  { ...evidence, state: { kind: 'empty' } },
  { ...evidence, state: { kind: 'error', message: 'unavailable' } },
  { ...evidence, data: undefined }
];
it.each([true, false])('restores the chosen disclosure state (expanded=%s) after merging split charts', expanded => {
  const component = (mode: 'chart' | 'split', result: ExplorePageResultState = evidence) => (
    <Subject query={{ ...query, metricView: encodeMetricView({ mode, hidden: [] }) }} result={result} />
  );
  const view = render(component('chart'));
  const disclosure = () => screen.getByRole('button', { name: /exploreMetric.summary.title/u });
  fireEvent.click(disclosure());
  if (!expanded) fireEvent.click(disclosure());

  view.rerender(component('split'));
  expectNoSummary();
  view.rerender(component('chart'));
  expect(disclosure()).toHaveAttribute('aria-expanded', String(expanded));
  if (!expanded) fireEvent.click(disclosure());
  expect(screen.getAllByRole('cell').map(cell => cell.textContent)).toEqual([
    '0',
    '5',
    '5',
    '2.5',
    '2',
    '10',
    '10',
    '10',
    '10',
    '1'
  ]);
  view.rerender(component('chart', { kind: 'stale_error', errorKind: 'permission', evidence }));
  expectNoSummary();
  expect(screen.queryByText('Trend')).not.toBeInTheDocument();
});

it.each(suppressed)('does not show summary data for unavailable state $kind', result => {
  render(<Subject query={query} result={result} openPath={vi.fn()} />);
  expectNoSummary();
});

it('does not invent zero summary rows for a visible all-gap output', () => {
  const result = {
    ...evidence,
    state: {
      kind: 'ready' as const,
      series: [{ key: 'gap', name: 'gap', refId: 'a', labels: {}, allowsGaps: true, points: [[1000, null]] }]
    }
  };
  render(<Subject query={query} result={result} openPath={vi.fn()} />);
  expectNoSummary();
});

it('keeps an unscoped current summary read-only and isolates non-metric routes', () => {
  const view = render(
    <Subject query={{ signal: 'metrics', timeRange: 'last-30m' }} result={evidence} openPath={vi.fn()} />
  );
  const disclosure = screen.getByRole('button', { name: /exploreMetric.summary.title/u });
  expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  fireEvent.click(disclosure);
  expect(screen.getByRole('table')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'exploreInvestigation.actions.openLogs' })).not.toBeInTheDocument();
  view.rerender(<Subject query={{ signal: 'logs', timeRange: 'last-30m' }} result={evidence} openPath={vi.fn()} />);
  expectNoSummary();
});
