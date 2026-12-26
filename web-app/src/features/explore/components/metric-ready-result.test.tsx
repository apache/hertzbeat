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
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MetricReadyResult } from './metric-ready-result';
import type { MetricConsole } from '../model/explore-signal-contract';

vi.mock('react-i18next', async original => ({
  ...(await original<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } })
}));
vi.mock('@/platform/perses/runtime/native-histogram-plot', () => ({
  default: ({ mode }: { mode: string }) => <output>{mode}</output>
}));
const runtime = vi.hoisted(() => ({ received: vi.fn() }));
vi.mock('@/platform/perses', async importOriginal => ({
  ...(await importOriginal<typeof import('@/platform/perses')>()),
  HertzBeatMetricTimeSeriesResult: (props: { onTimeWindowChange?: (value: { from: number; to: number }) => void }) => {
    runtime.received(props);
    return <button onClick={() => props.onTimeWindowChange?.({ from: 150, to: 250 })}>Metric chart</button>;
  }
}));

const data: MetricConsole = {
  context: null,
  query: 'actual_cpu{workspace_id="default"}',
  datasource: 'greptime',
  queryMode: 'range',
  results: null,
  stats: null,
  emptyStateReason: null,
  errorMessage: null
};
const series = [
  {
    key: 'cpu-1',
    name: 'cpu',
    labels: { host: 'operator-a' },
    points: [
      [100, 0],
      [200, 12]
    ]
  }
];
const t = ((key: string) => key) as TFunction;

function subject(onTimeWindowChange = vi.fn()) {
  return (
    <MetricReadyResult
      data={data}
      series={series}
      query={{ signal: 'metrics', timeRange: 'last-30m', query: 'cpu' }}
      timeWindow={{ from: 100, to: 300 }}
      revision={0}
      t={t}
      onTimeWindowChange={onTimeWindowChange}
    />
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe('metric result display', () => {
  it('opens the saved bucket view and keeps mixed metrics on the ordinary trend', () => {
    const distribution = {
      ...series[0]!,
      key: 'buckets',
      unit: 'count',
      histogramUnit: 'ms',
      histograms: [{ timestamp: 200, histogram: { count: 12, sum: '20', buckets: [] } }]
    };
    const query = {
      signal: 'metrics' as const,
      timeRange: 'last-30m' as const,
      query: 'cpu',
      metricView: JSON.stringify({ mode: 'chart', hidden: [], distribution: 'heatmap' })
    };
    const props = { data, query, timeWindow: { from: 100, to: 300 }, revision: 0, t };
    const onViewChange = vi.fn();
    const result = render(<MetricReadyResult {...props} series={[distribution]} onViewChange={onViewChange} />);
    expect(result.container.querySelector('[data-distribution="heatmap"]')).toBeVisible();
    expect(screen.queryByText('Metric chart')).toBeNull();
    fireEvent.click(screen.getByText('exploreMetric.histogram'));
    expect(onViewChange).toHaveBeenCalledWith(expect.objectContaining({ distribution: 'histogram' }));
    result.rerender(<MetricReadyResult {...props} series={[distribution, ...series]} onViewChange={onViewChange} />);
    expect(screen.getByText('Metric chart')).toBeVisible();
    expect(result.container.querySelector('[data-distribution]')).toBeNull();
  });

  it('uses the displayed unit for the chart, bounds and gaps while keeping the raw table', () => {
    const samples = [
      {
        ...series[0]!,
        unit: 'ms',
        allowsGaps: true,
        points: [
          [100, '1250'],
          [200, null]
        ]
      }
    ];
    const graph = (mode: string) => (
      <MetricReadyResult
        data={data}
        series={samples}
        onViewChange={vi.fn()}
        query={{
          signal: 'metrics',
          timeRange: 'last-30m',
          metricView: JSON.stringify({ mode, hidden: [], chart: { displayUnit: 's', min: 0, max: 2000 } })
        }}
        timeWindow={{ from: 100, to: 300 }}
        revision={1}
        t={t}
      />
    );
    const page = render(graph('chart'));
    expect(runtime.received).toHaveBeenCalledWith(
      expect.objectContaining({
        timeSeriesYDomain: { min: 0, max: 2 },
        outcome: expect.objectContaining({
          data: expect.objectContaining({
            series: [
              expect.objectContaining({
                unit: 's',
                points: [
                  { timestamp: 100, value: 1.25 },
                  { timestamp: 200, value: null }
                ]
              })
            ]
          })
        })
      })
    );
    page.rerender(graph('table'));
    expect(screen.getAllByText('1250').length).toBeGreaterThan(0);
    expect(samples[0]?.points[0]).toEqual([100, '1250']);
  });

  it.each(['chart', 'split'])('blocks conflicting scales in a restored %s view', mode => {
    render(
      <MetricReadyResult
        data={data}
        series={[
          { ...series[0]!, unit: 'ms' },
          { ...series[0]!, key: 'second', unit: 'B' }
        ]}
        onViewChange={vi.fn()}
        alertReturnPath="/explore?signal=metrics"
        query={{
          signal: 'metrics',
          timeRange: 'last-30m',
          metricView: JSON.stringify({ mode, hidden: [], chart: { displayUnit: 's' }, splitBy: 'host' })
        }}
        timeWindow={{ from: 100, to: 300 }}
        revision={1}
        t={t}
      />
    );
    expect(screen.getByText('explore.metricChart.incompatibleUnit')).toBeInTheDocument();
    expect(runtime.received).not.toHaveBeenCalled();
  });

  it('keeps count semantics and display units in the chart and sample view', () => {
    render(
      <MetricReadyResult
        data={data}
        series={[{ ...series[0]!, unit: '{transaction}/s', sampleSemantics: 'rate' }]}
        query={{ signal: 'metrics', timeRange: 'last-30m', query: 'payment_transactions_total' }}
        timeWindow={{ from: 100, to: 300 }}
        revision={0}
        t={t}
      />
    );
    expect(screen.getByText(/exploreMetric.sampleSemantics.rate/u)).toBeVisible();
    expect(runtime.received.mock.calls.at(-1)?.[0].outcome.data.series[0]).toMatchObject({
      unit: 'exploreMetric.units.transactionsPerSecond',
      displayName: expect.stringContaining('exploreMetric.sampleSemantics.rate')
    });
    fireEvent.click(screen.getByRole('button', { name: 'exploreMetric.table' }));
    expect(screen.getAllByText('exploreMetric.units.transactionsPerSecond')).toHaveLength(2);
  });

  it('keeps mixed sample windows attached to each series without rewriting its name or alias', () => {
    const input = [
      { ...series[0]!, name: 'payments', unit: '{transaction}', sampleSemantics: 'cumulative' as const },
      {
        ...series[0]!,
        key: 'cpu-2',
        name: 'credits',
        alias: 'Balance',
        unit: 'credits',
        sampleSemantics: 'delta' as const
      }
    ];
    render(
      <MetricReadyResult
        data={data}
        series={input}
        query={{ signal: 'metrics', timeRange: 'last-30m', query: 'payments' }}
        timeWindow={{ from: 100, to: 300 }}
        revision={1}
        t={t}
      />
    );
    expect(runtime.received.mock.calls.at(-1)?.[0].outcome.data.series).toMatchObject([
      {
        unit: 'exploreMetric.units.transactions',
        displayName: expect.stringContaining('exploreMetric.sampleSemantics.cumulative')
      },
      { unit: 'credits', displayName: expect.stringContaining('exploreMetric.sampleSemantics.delta') }
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'exploreMetric.table' }));
    expect(screen.getByText('#1 payments · exploreMetric.sampleSemantics.cumulative')).toBeVisible();
    expect(screen.getByText('#2 Balance · exploreMetric.sampleSemantics.delta · credits')).toBeVisible();
    expect(input[0]).toMatchObject({ name: 'payments', unit: '{transaction}' });
    expect(input[1]).toMatchObject({ name: 'credits', alias: 'Balance' });
  });

  it('alternates chart and table using the same evidence and persists only display preference', () => {
    render(subject());
    expect(screen.getByRole('button', { name: 'Metric chart' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'explore.samples' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'exploreMetric.table' }));
    expect(screen.queryByRole('button', { name: 'Metric chart' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getAllByText('host=operator-a')).toHaveLength(1);
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(localStorage.getItem('hertzbeat.explore.metrics.display')).toBe('table');
    cleanup();
    render(subject());
    expect(screen.getByRole('table')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'exploreMetric.chart' }));
    const snapshot = runtime.received.mock.calls.at(-1)?.[0];
    expect(snapshot.outcome.data.series[0].points).toEqual([
      { timestamp: 100, value: 0 },
      { timestamp: 200, value: 12 }
    ]);
  });

  it('forwards exact chart range changes and shows the executed response query rather than the draft', () => {
    const zoom = vi.fn();
    render(subject(zoom));
    fireEvent.click(screen.getByRole('button', { name: 'Metric chart' }));
    expect(zoom).toHaveBeenCalledExactlyOnceWith({ from: 150, to: 250 });
    expect(screen.getByText(data.query!)).toBeInTheDocument();
    expect(screen.getByText(data.query!).closest('details')).not.toHaveAttribute('open');
  });

  it('keeps the exact sample accessible while rendering a compact numeric value', () => {
    const raw = 0.003974855285274746;
    render(
      <MetricReadyResult
        data={data}
        series={[{ ...series[0]!, points: [[100, raw]] }]}
        query={{ signal: 'metrics', timeRange: 'last-30m', query: 'cpu' }}
        timeWindow={{ from: 100, to: 300 }}
        revision={0}
        t={t}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'exploreMetric.table' }));
    const value = screen.getByText('0.00397486');
    expect(value).toHaveAttribute('title', String(raw));
    expect(value).toHaveAttribute('aria-label', String(raw));
  });
});

it.each([
  { hidden: ['a'], message: 'noOutputs', review: true },
  { hidden: ['a', 'b'], message: 'allHidden', review: false }
])('reports $message and offers query recovery only for a visible source', ({ hidden, message, review }) => {
  runtime.received.mockClear();
  const composition: NonNullable<MetricConsole['composition']> = {
    plan: {
      version: 1,
      queries: [
        { refId: 'a', metric: 'cpu' },
        { refId: 'b', metric: 'memory' }
      ],
      formulas: []
    },
    sources: [
      { refId: 'a', state: 'error', series: [] },
      { refId: 'b', state: 'empty', series: [] }
    ],
    formulas: []
  };
  render(
    <MetricReadyResult
      data={{ ...data, composition }}
      series={[]}
      query={{ signal: 'metrics', timeRange: 'last-30m', metricView: JSON.stringify({ mode: 'chart', hidden }) }}
      timeWindow={{ from: 100, to: 300 }}
      revision={1}
      t={t}
      onViewChange={vi.fn()}
    />
  );
  expect(screen.getByText('explore.metricComposition.' + message)).toHaveAttribute('role', 'status');
  const action = screen.queryByRole('button', { name: 'explore.recovery.reviewQuery' });
  if (review) expect(action).toBeEnabled();
  else expect(action).toBeNull();
  expect(runtime.received).not.toHaveBeenCalled();
});
it('shows invalid display recovery instead of silently drawing the default graph', () => {
  cleanup();
  runtime.received.mockClear();
  const onViewChange = vi.fn();
  render(
    <MetricReadyResult
      data={data}
      series={series}
      query={{ signal: 'metrics', timeRange: 'last-30m', metricView: 'invalid' }}
      timeWindow={{ from: 100, to: 300 }}
      revision={1}
      t={t}
      onViewChange={onViewChange}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'explore.metricComposition.resetView' }));
  expect(onViewChange).toHaveBeenCalledWith({ mode: 'chart', hidden: [] });
  expect(runtime.received).not.toHaveBeenCalled();
});
it('uses native shared Y limits for uniform splits and leaves independent limits automatic', () => {
  cleanup();
  runtime.received.mockClear();
  const splitSeries = [
    ...series,
    {
      ...series[0]!,
      key: 'cpu-2',
      labels: { host: 'operator-b' },
      points: [
        [100, 5],
        [200, 20]
      ]
    }
  ];
  const query = {
    signal: 'metrics',
    timeRange: 'last-30m',
    query: 'cpu',
    metricView: JSON.stringify({ mode: 'split', hidden: [], splitBy: 'host' })
  } as const;
  const view = render(
    <MetricReadyResult
      data={data}
      series={splitSeries}
      query={query}
      timeWindow={{ from: 100, to: 300 }}
      revision={1}
      t={t}
      onViewChange={vi.fn()}
    />
  );
  expect(
    runtime.received.mock.calls.slice(-2).map(call => (call[0] as { timeSeriesYDomain?: unknown }).timeSeriesYDomain)
  ).toEqual([
    { min: 0, max: 20 },
    { min: 0, max: 20 }
  ]);
  view.rerender(
    <MetricReadyResult
      data={data}
      series={splitSeries}
      query={{
        ...query,
        metricView: JSON.stringify({ mode: 'split', hidden: [], splitBy: 'host', splitScale: 'independent' })
      }}
      timeWindow={{ from: 100, to: 300 }}
      revision={1}
      t={t}
      onViewChange={vi.fn()}
    />
  );
  expect(runtime.received.mock.calls.at(-1)?.[0].timeSeriesYDomain).toBeUndefined();
});
it('does not mount a fake formula chart when only all-gap output is visible', () => {
  cleanup();
  runtime.received.mockClear();
  const gap = {
    key: 'f1',
    name: 'f1',
    refId: 'f1',
    allowsGaps: true,
    labels: {},
    points: [
      [100, null],
      [200, null]
    ]
  };
  render(
    <MetricReadyResult
      data={data}
      series={[{ ...series[0]!, refId: 'a' }, gap]}
      query={{ signal: 'metrics', timeRange: 'last-30m', metricView: JSON.stringify({ mode: 'chart', hidden: ['a'] }) }}
      timeWindow={{ from: 100, to: 300 }}
      revision={1}
      t={t}
      onViewChange={vi.fn()}
    />
  );
  expect(runtime.received).not.toHaveBeenCalled();
  expect(screen.getByText('explore.metricComposition.noOutputs')).toBeInTheDocument();
});

it('keeps unknown units visible as a short warning with keyboard-accessible details', () => {
  cleanup();
  render(subject());
  const summary = screen.getByText('explore.metricComposition.unknownUnitsShort');
  expect(summary.tagName).toBe('SUMMARY');
  expect(summary).toBeVisible();
  expect(summary.closest('details')).not.toHaveAttribute('open');
  expect(screen.getByText('explore.metricComposition.unknownUnits').closest('details')).toBe(
    summary.closest('details')
  );
  cleanup();
});

it('pages through all returned samples without mounting more than 100 rows or changing the query', () => {
  const onViewChange = vi.fn();
  const renderTable = (count: number) => (
    <MetricReadyResult
      data={data}
      series={[{ ...series[0]!, points: Array.from({ length: count }, (_, i) => [1000 + i, i]) }]}
      query={{ signal: 'metrics', timeRange: 'last-30m', metricView: JSON.stringify({ mode: 'table', hidden: [] }) }}
      timeWindow={{ from: 1000, to: 1200 }}
      revision={1}
      t={t}
      onViewChange={onViewChange}
    />
  );
  const { rerender } = render(renderTable(137));
  const table = screen.getByRole('table', { name: 'explore.samples' });
  expect(table.querySelectorAll('tbody tr')).toHaveLength(100);
  expect(table.querySelector('tbody tr time')).toHaveAttribute('datetime', new Date(1136).toISOString());
  fireEvent.click(screen.getByRole('button', { name: 'explore.perses.nextPage' }));
  expect(table.querySelectorAll('tbody tr')).toHaveLength(37);
  expect(table.querySelector('tbody tr time')).toHaveAttribute('datetime', new Date(1036).toISOString());
  expect(table.querySelector('tbody tr:last-child [data-value]')).toHaveTextContent('0');
  expect(screen.getByRole('button', { name: 'explore.perses.nextPage' })).toBeDisabled();
  expect(onViewChange).toHaveBeenCalledTimes(0);
  rerender(renderTable(2));
  expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'explore.perses.nextPage' })).toBeNull();
});

it('labels each interpolated value and preserves observed zeroes and unannotated points', () => {
  render(
    <MetricReadyResult
      data={data}
      series={[
        { ...series[0]!, sampleOrigins: { 100: 'observed', 200: 'linear' } },
        { ...series[0]!, key: 'untagged', points: [[500, 1]] }
      ]}
      query={{ signal: 'metrics', timeRange: 'last-30m', metricView: JSON.stringify({ mode: 'table', hidden: [] }) }}
      onViewChange={vi.fn()}
      timeWindow={{ from: 100, to: 500 }}
      revision={1}
      t={t}
    />
  );
  const table = screen.getByRole('table', { name: 'explore.samples' });
  expect(table.querySelectorAll('thead th')).toHaveLength(4);
  const rows = Array.from(table.querySelectorAll('tbody tr'));
  expect(rows.map(row => row.lastElementChild?.textContent)).toEqual([
    '',
    'explore.metricComposition.origin.linear',
    'explore.metricComposition.origin.observed'
  ]);
  expect(rows[2]?.querySelector('[data-value]')).toHaveTextContent('0');
});
