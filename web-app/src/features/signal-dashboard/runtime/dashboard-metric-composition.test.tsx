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

import { I18nextProvider } from 'react-i18next';
import { cleanup, render, screen, within, fireEvent } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { initializeI18n, loadLocale, i18n } from '@/core/i18n/i18n';
import type { MetricComposition } from '@/platform/perses/metrics/metric-composition';
import { formatShortLocalTime } from '@/shared/time';
import { DashboardMetricPanel } from './dashboard-metric-panel';
import { DashboardMetricComposition } from './dashboard-metric-composition';
const draw = vi.hoisted(() => vi.fn<(props: unknown) => React.ReactElement>(() => <div data-testid="chart" />));
vi.mock('@/platform/perses', async original => ({
  ...(await original<typeof import('@/platform/perses')>()),
  HertzBeatMetricTimeSeriesResult: draw
}));
beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(() => {
  draw.mockClear();
  cleanup();
});
const series = {
  key: 'a',
  refId: 'a',
  name: 'cpu',
  unit: 'percent',
  labels: { host: 'one' },
  points: [[1788761069000, 2]]
};
const data: MetricComposition = {
  plan: { version: 1, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [] },
  sources: [{ refId: 'a', state: 'ready', series: [series] }],
  formulas: []
};
const query = {
  signal: 'metrics',
  queryKind: 'composition',
  plan: data.plan,
  timeWindow: { from: 1788761069000, to: 1788761091000 }
} as const;
const messages = {
  loading: 'Loading',
  inactive: 'Inactive',
  empty: 'Empty',
  truncated: 'Truncated',
  truncationUnknown: 'Unknown',
  runtimeError: 'Error',
  failures: {
    'perses.query.invalid': 'Invalid',
    'perses.query.permission': 'Forbidden',
    'perses.query.overloaded': 'Overloaded',
    'perses.query.unavailable': 'Unavailable',
    'perses.query.contract': 'Contract'
  }
};
it('uses the saved distribution only in histogram chart panels', () => {
  const histogram = {
    ...series,
    unit: 'count',
    histogramUnit: 'ms',
    histograms: [{ timestamp: 1788761069000, histogram: { count: 2, sum: '3', buckets: [] } }]
  };
  const result: MetricComposition = { ...data, sources: [{ refId: 'a', state: 'ready', series: [histogram] }] };
  const props = {
    query,
    outcome: { state: 'ready' as const, data: result, truncated: false as const },
    title: 'Latency',
    messages,
    runtimeIdentity: 'test'
  };
  const view = { mode: 'chart' as const, hidden: [], distribution: 'heatmap' as const };
  const el = render(<DashboardMetricComposition {...props} view={view} />, {
    wrapper: ({ children }) => <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
  });
  expect(el.container.querySelector('[data-distribution="heatmap"]')).toBeVisible();
  expect(screen.queryByTestId('chart')).toBeNull();
  el.rerender(<DashboardMetricComposition {...props} view={{ ...view, mode: 'table' }} />);
  expect(screen.getByRole('table')).toBeVisible();
  expect(el.container.querySelector('[data-distribution]')).toBeNull();
});

it('distinguishes all-hidden from no numeric outputs without mounting an empty chart', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricComposition
        query={query}
        outcome={{ state: 'ready', data, truncated: false }}
        view={{ mode: 'chart', hidden: ['a'] }}
        title="CPU"
        messages={messages}
        runtimeIdentity="test"
      />
    </I18nextProvider>
  );
  expect(screen.getByRole('status')).toHaveTextContent(i18n.t('explore.metricComposition.allHidden'));
  expect(screen.queryByTestId('chart')).toBeNull();
});
it('formats samples in the selected timezone and exposes the original timestamp and value', () => {
  const rawValue = 44.4773831659;
  const measured = { ...series, points: [[1788761069000, rawValue]] };
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricComposition
        query={query}
        outcome={{
          state: 'ready',
          data: { ...data, sources: [{ refId: 'a', state: 'ready', series: [measured] }] },
          truncated: false
        }}
        view={{ mode: 'table', hidden: [] }}
        title="CPU"
        messages={messages}
        runtimeIdentity="test"
        timeZone="UTC"
      />
    </I18nextProvider>
  );
  expect(document.querySelector('time')).toHaveTextContent(
    formatShortLocalTime(1788761069000, { date: true, year: true, timeZone: 'UTC' })
  );
  expect(document.querySelector('time')).toHaveAttribute('datetime', new Date(1788761069000).toISOString());
  expect(screen.getByLabelText(String(rawValue))).toHaveAttribute('title', String(rawValue));
  expect(screen.getByLabelText(String(rawValue))).toHaveTextContent('44.4774');
});

it('identifies grouped samples and their distinct instants in a repeated local hour without hovering', () => {
  const first = Date.UTC(2026, 10, 1, 5, 30, 0, 125);
  const second = first + 3_600_000;
  const grouped = ['east', 'west', 'west'].map((host, index) => ({
    ...series,
    key: `cpu-${index}`,
    labels: { __name__: 'cpu', host },
    points: [
      [first, index],
      [second, index + 10]
    ]
  }));
  render(
    <DashboardMetricComposition
      query={query}
      outcome={{
        state: 'ready',
        data: { ...data, sources: [{ refId: 'a', state: 'ready', series: grouped }] },
        truncated: false
      }}
      view={{ mode: 'table', hidden: [] }}
      title="CPU"
      messages={messages}
      runtimeIdentity="grouped"
      timeZone="America/New_York"
    />,
    { wrapper: ({ children }) => <I18nextProvider i18n={i18n}>{children}</I18nextProvider> }
  );
  const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
  const references = rows.slice(0, 3).map(row => within(row).getAllByRole('cell')[1]!.textContent);
  expect(references[0]).toContain('host=east');
  expect(references[1]).toContain('host=west');
  expect(references[2]).toContain('host=west');
  expect(new Set(references).size).toBe(3);
  expect(references.join(' ')).not.toContain('__name__');
  expect(within(rows[0]!).getAllByRole('cell')[1]).toHaveAccessibleName(references[0]!);
  for (const [index, instant] of [second, first].entries()) {
    const time = within(rows[index * 3]!)
      .getAllByRole('cell')[0]!
      .querySelector('time');
    expect(time).toHaveAttribute('datetime', new Date(instant).toISOString());
    expect(time).toHaveTextContent(
      formatShortLocalTime(instant, {
        date: true,
        year: true,
        milliseconds: true,
        timeZone: 'America/New_York'
      })
    );
  }
  expect(rows[0]!.querySelector('time')!.textContent).not.toEqual(rows[3]!.querySelector('time')!.textContent);
});

it('retains source and formula failure reasons and never charts all-null samples', () => {
  const unavailable: MetricComposition = {
    ...data,
    sources: [{ refId: 'a', state: 'storage_unavailable', series: [] }],
    formulas: [
      {
        id: 'f1',
        expression: 'a / 0',
        state: 'empty',
        reason: 'samples',
        series: [{ ...series, refId: 'f1', allowsGaps: true, points: [[1788761069000, null]] }]
      }
    ]
  };
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricComposition
        query={query}
        outcome={{ state: 'ready', data: unavailable, truncated: false }}
        view={{ mode: 'chart', hidden: [] }}
        title="CPU"
        messages={messages}
        runtimeIdentity="test"
      />
    </I18nextProvider>
  );
  expect(
    screen.getByText(new RegExp(i18n.t('explore.metricComposition.states.storage_unavailable')))
  ).toBeInTheDocument();
  expect(screen.getByText(new RegExp(i18n.t('explore.metricComposition.reasons.samples')))).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent(i18n.t('explore.metricComposition.noOutputs'));
  expect(screen.queryByTestId('chart')).toBeNull();
});

it('renders the requested per-series number reduction after a handoff', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricComposition
        query={query}
        outcome={{ state: 'ready', data, truncated: false }}
        view={{ mode: 'number', hidden: [], numberCalculation: 'count' }}
        title="Samples"
        messages={messages}
        runtimeIdentity="ready"
      />
    </I18nextProvider>
  );
  expect(screen.getByRole('article')).toHaveTextContent('1');
  expect(screen.queryByTestId('chart')).not.toBeInTheDocument();
});

it('displays the authored output alias and renders the last finite sample in the selected zone', () => {
  const sample = { ...data, plan: { ...data.plan, queries: [{ ...data.plan.queries[0]!, alias: 'Processor time' }] } };
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricComposition
        query={query}
        outcome={{ state: 'ready', data: sample, truncated: false }}
        view={{ mode: 'number', hidden: [] }}
        title="CPU"
        timeZone="Asia/Seoul"
        messages={messages}
        runtimeIdentity="ready"
      />
    </I18nextProvider>
  );
  const card = screen.getByRole('article', { name: /Processor time/ });
  expect(card).toHaveTextContent('host=one');
  expect(card.querySelector('time')).toHaveAttribute('dateTime', new Date(series.points[0]![0]!).toISOString());
  expect(card.querySelector('time')).toHaveTextContent(
    formatShortLocalTime(series.points[0]![0]!, { date: true, year: true, timeZone: 'Asia/Seoul' })
  );
});

it('pages past the newest 100 values in a dashboard without losing the last reading', () => {
  const readings = { ...series, points: Array.from({ length: 101 }, (_, i) => [1788761069000 + i, i]) };
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricComposition
        query={query}
        outcome={{
          state: 'ready',
          data: { ...data, sources: [{ refId: 'a', state: 'ready', series: [readings] }] },
          truncated: false
        }}
        view={{ mode: 'table', hidden: [] }}
        title="CPU"
        messages={messages}
        runtimeIdentity="page"
        timeZone="UTC"
      />
    </I18nextProvider>
  );
  const table = screen.getByRole('table', { name: i18n.t('explore.samples') });
  expect(table.querySelectorAll('tbody tr')).toHaveLength(100);
  fireEvent.click(screen.getByRole('button', { name: i18n.t('explore.perses.nextPage') }));
  expect(table.querySelectorAll('tbody tr')).toHaveLength(1);
  expect(table.querySelector('tbody tr [data-value]')).toHaveTextContent('0');
  fireEvent.click(screen.getByRole('button', { name: i18n.t('explore.perses.previousPage') }));
  expect(table.querySelector('tbody tr [data-value]')).toHaveTextContent('100');
});

it('labels distinct split tuples and keeps missing label values distinct from empty strings', () => {
  const dimensions: Record<string, string>[] = [
    { zone: 'x,y', rack: 'z' },
    { zone: 'x', rack: 'y,z' },
    { zone: 'x', rack: '' },
    { zone: 'x' }
  ];
  const grouped = dimensions.map((labels, i) => ({ ...series, key: 'key-' + i, labels }));
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricComposition
        query={query}
        outcome={{
          state: 'ready',
          data: { ...data, sources: [{ refId: 'a', state: 'ready', series: grouped }] },
          truncated: false
        }}
        view={{ mode: 'split', hidden: [], splitBy: ['zone', 'rack'] }}
        title="CPU"
        messages={messages}
        runtimeIdentity="split"
      />
    </I18nextProvider>
  );
  expect(screen.getAllByTestId('chart')).toHaveLength(4);
  for (const title of [
    'zone: x,y · rack: z',
    'zone: x · rack: y,z',
    'zone: x · rack: ""',
    'zone: x · rack: ' + i18n.t('explore.metricComposition.missingLabel')
  ])
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
});

const locale = {
  wrapper: ({ children }: { children: import('react').ReactNode }) => (
    <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
  )
};
it('restores an Explore chart style and bounded axis on the same composition', () => {
  render(
    <DashboardMetricComposition
      query={query}
      outcome={{ state: 'ready', data, truncated: false }}
      view={{
        mode: 'chart',
        hidden: [],
        chart: { display: 'line', lineStyle: 'dashed', lineWidth: 3, legend: false, min: 0, max: 10 }
      }}
      title="Latency"
      messages={messages}
      runtimeIdentity="ready"
    />,
    locale
  );
  expect(draw.mock.calls[0]?.[0]).toMatchObject({
    timeSeriesAppearance: 'workbench',
    timeSeriesDisplay: 'line',
    timeSeriesStyle: { lineStyle: 'dashed', lineWidth: 3 },
    timeSeriesLegend: false,
    timeSeriesYDomain: { min: 0, max: 10 }
  });
});

const sampleTime = query.timeWindow.from;
function panel(samples: MetricComposition['sources'][number]['series']) {
  return {
    query,
    outcome: {
      state: 'ready' as const,
      data: { ...data, sources: [{ refId: 'a', state: 'ready' as const, series: samples }] },
      truncated: false as const
    },
    title: 'Latency',
    messages,
    runtimeIdentity: 'ready'
  };
}

it('scales only the graph, preserving gaps, zeroes and source bounds after a rerender', () => {
  const points = [
    [sampleTime, 0],
    [sampleTime + 1000, null],
    [sampleTime + 2000, 2500]
  ];
  const props = panel([{ ...series, unit: 'ms', points }]);
  const chart = {
    display: 'bar' as const,
    palette: 'consistent' as const,
    displayUnit: 's' as const,
    min: 0,
    max: 3000
  };
  const graph = <DashboardMetricComposition {...props} view={{ mode: 'chart', hidden: [], chart }} />;
  const result = render(graph, locale);
  const plotted = {
    timeSeriesDisplay: 'bar',
    timeSeriesStyle: { palette: 'consistent' },
    timeSeriesYDomain: { min: 0, max: 3 },
    outcome: { data: { series: [{ unit: 's', points: [{ value: 0 }, { value: null }, { value: 2.5 }] }] } }
  };
  expect(draw.mock.calls.at(-1)?.[0]).toMatchObject(plotted);
  result.rerender(<DashboardMetricComposition {...props} view={{ mode: 'table', hidden: [], chart }} />);
  expect(screen.getByRole('table')).toHaveTextContent('2500 ms');
  result.rerender(graph);
  expect(draw.mock.calls.at(-1)?.[0]).toMatchObject(plotted);
  expect(points[2]).toEqual([sampleTime + 2000, 2500]);
  expect(chart.max).toBe(3000);
});

it('shares a converted split scale and keeps independent graphs unbounded', () => {
  const props = panel(
    [1000, 3500].map((value, i) => ({
      ...series,
      key: String(i),
      labels: { host: String(i) },
      unit: 'ms',
      points: [[sampleTime, value]]
    }))
  );
  const view = {
    mode: 'split' as const,
    hidden: [],
    splitBy: 'host',
    chart: { displayUnit: 's' as const, min: 0, max: 4000, legend: false }
  };
  const result = render(<DashboardMetricComposition {...props} view={view} />, locale);
  expect(draw.mock.calls).toHaveLength(2);
  for (const [settings] of draw.mock.calls)
    expect(settings).toMatchObject({ timeSeriesYDomain: { min: 1, max: 3.5 }, timeSeriesLegend: false });
  expect(draw.mock.calls[0]?.[0]).toMatchObject({ outcome: { data: { series: [{ points: [{ value: 3.5 }] }] } } });
  result.rerender(<DashboardMetricComposition {...props} view={{ ...view, splitScale: 'independent' }} />);
  expect(draw.mock.calls.at(-1)?.[0]).toHaveProperty('timeSeriesYDomain', undefined);
});

it('explains incompatible units or unsafe axes without mislabelling a chart', () => {
  const props = panel([series]);
  const result = render(
    <DashboardMetricComposition {...props} view={{ mode: 'chart', hidden: [], chart: { displayUnit: 's' } }} />,
    locale
  );
  expect(screen.getByRole('status')).toHaveTextContent(i18n.t('explore.metricChart.incompatibleUnit', { unit: 's' }));
  result.rerender(
    <DashboardMetricComposition {...props} view={{ mode: 'chart', hidden: [], chart: { min: 1e308, max: 1e308 } }} />
  );
  expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('explore.metricChart.unsafeRange'));
  expect(draw).not.toHaveBeenCalled();
});

it('preserves the panel display unless the saved view overrides it', () => {
  const { query, outcome, ...common } = panel([series]);
  const props = {
    data: { kind: 'metric-composition' as const, query, outcome },
    common: { ...common, ariaLabel: 'Query', className: undefined, variant: 'fill' as const }
  };
  const visual = { display: 'bar' as const };
  const plugin = { kind: 'TimeSeriesChart' as const, spec: { visual } };
  const result = render(<DashboardMetricPanel {...props} plugin={plugin} />, locale);
  expect(draw.mock.calls.at(-1)?.[0]).toMatchObject({ timeSeriesDisplay: 'bar' });
  result.rerender(
    <DashboardMetricPanel
      {...props}
      plugin={{
        kind: 'TimeSeriesChart',
        spec: { visual, metricView: { mode: 'chart', hidden: [], chart: { display: 'line' } } }
      }}
    />
  );
  expect(draw.mock.calls.at(-1)?.[0]).toMatchObject({ timeSeriesDisplay: 'line' });
});
