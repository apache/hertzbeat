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
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { encodeMetricView, type MetricView } from '@/platform/perses';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { MetricConsole } from '../model/explore-signal-contract';
import { MetricReadyResult } from './metric-ready-result';

const chart = vi.hoisted(() => ({ mounted: vi.fn(), unmounted: vi.fn(), received: vi.fn() }));
vi.mock('@/platform/perses', async original => {
  const { useEffect } = await import('react');
  function Chart(props: { onTimeWindowChange?: (window: { from: number; to: number }) => void }) {
    useEffect(() => {
      chart.mounted();
      return () => {
        chart.unmounted();
      };
    }, []);
    chart.received(props);
    return (
      <button type="button" onClick={() => props.onTimeWindowChange?.({ from: 150, to: 250 })}>
        Real metric chart
      </button>
    );
  }
  return { ...(await original<typeof import('@/platform/perses')>()), HertzBeatMetricTimeSeriesResult: Chart };
});
beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const data: MetricConsole = {
  context: null,
  query: 'actual_cpu',
  datasource: 'greptime',
  queryMode: 'range',
  results: null,
  stats: null,
  emptyStateReason: null,
  errorMessage: null
};
const series = ['a', 'b'].map(refId => ({
  key: refId,
  refId,
  name: 'cpu',
  labels: { host: refId },
  points: [
    [100, 0],
    [200, 12]
  ]
}));

it('keeps one sized chart instance through Chart/Data/Chart while only the active evidence is accessible', () => {
  const change = vi.fn();
  const zoom = vi.fn();
  const base: MetricView = { mode: 'chart', hidden: ['b'], chart: { display: 'line', legend: true } };
  const subject = (mode: 'chart' | 'table', revision = 1) => (
    <I18nextProvider i18n={i18n}>
      <MetricReadyResult
        data={{
          ...data,
          composition: {
            plan: {
              version: 1,
              queries: [
                { refId: 'a', metric: 'cpu' },
                { refId: 'b', metric: 'cpu' }
              ],
              formulas: []
            },
            sources: series.map(item => ({ refId: item.refId, state: 'ready' as const, series: [item] })),
            formulas: []
          }
        }}
        series={series}
        query={{
          signal: 'metrics',
          timeRange: 'last-30m',
          timeZone: 'Asia/Shanghai',
          metricView: encodeMetricView({ ...base, mode })
        }}
        timeWindow={{ from: 100, to: 300 }}
        revision={revision}
        t={i18n.t}
        onViewChange={change}
        onTimeWindowChange={zoom}
      />
    </I18nextProvider>
  );
  const view = render(subject('table'));
  expect(chart.mounted).not.toHaveBeenCalled();
  view.rerender(subject('chart'));
  const canvas = screen.getByRole('button', { name: 'Real metric chart' });
  const identity = chart.received.mock.calls.at(-1)?.[0].runtimeIdentity;
  const expand = screen.getByRole('button', { name: i18n.t('explore.metricChart.expand') });
  fireEvent.click(expand);
  expect(canvas.closest('[data-metric-expanded]')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: i18n.t('explore.metricChart.restore') })).toBe(expand);
  fireEvent.keyDown(canvas, { key: 'Escape' });
  expect(expand).toHaveFocus();
  expect(canvas.closest('[data-metric-expanded]')).toBeNull();
  expect(chart.received.mock.calls.at(-1)?.[0].runtimeIdentity).toBe(identity);
  expect(chart.mounted).toHaveBeenCalledOnce();
  expect(chart.unmounted).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: i18n.t('exploreMetric.data') }));
  expect(change).toHaveBeenLastCalledWith({ ...base, mode: 'table' });
  view.rerender(subject('table'));
  expect(canvas).toBeInTheDocument();
  expect(canvas.closest('[aria-hidden="true"]')).toHaveAttribute('inert');
  expect(canvas.closest('[aria-hidden="true"]')).not.toHaveAttribute('hidden');
  expect(screen.queryByRole('button', { name: 'Real metric chart' })).not.toBeInTheDocument();
  expect(screen.getByRole('table', { name: i18n.t('explore.samples') })).toBeVisible();
  expect(screen.getByRole('table', { name: i18n.t('explore.samples') }).querySelector('time')).toHaveTextContent(
    '08:00:00'
  );
  expect(screen.queryByText('host=b')).not.toBeInTheDocument();
  expect(chart.mounted).toHaveBeenCalledOnce();
  expect(chart.unmounted).not.toHaveBeenCalled();
  expect(zoom).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: i18n.t('exploreMetric.chart') }));
  view.rerender(subject('chart'));
  expect(screen.getByRole('button', { name: 'Real metric chart' })).toBe(canvas);
  expect(canvas.closest('[inert]')).toBeNull();
  expect(chart.received.mock.calls.at(-1)?.[0]).toMatchObject({
    runtimeIdentity: identity,
    query: { timeWindow: { from: 100, to: 300 } },
    timeSeriesAppearance: 'workbench',
    timeSeriesDisplay: 'line',
    timeSeriesLegend: true
  });
  expect(chart.mounted).toHaveBeenCalledOnce();
  fireEvent.click(canvas);
  expect(zoom).toHaveBeenCalledExactlyOnceWith({ from: 150, to: 250 });
  view.rerender(subject('table'));
  view.rerender(subject('table', 2));
  expect(canvas).not.toBeInTheDocument();
  expect(chart.unmounted).toHaveBeenCalledOnce();
  expect(chart.mounted).toHaveBeenCalledOnce();
});
