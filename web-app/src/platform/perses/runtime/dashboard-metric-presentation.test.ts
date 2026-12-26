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

import { expect, it, vi } from 'vitest';
import { formatTime } from '@perses-dev/components/dist/model/time';
import { dashboardMetricPresentation, fixedMetricChart } from './dashboard-metric-presentation';
import type { TimeSeriesData } from '@perses-dev/spec';
import { generateCompleteTimestamps } from '@perses-dev/heatmap-chart-plugin/lib/utils/data-transform';

it('converts samples and reference lines from the same source unit without mutating either input', () => {
  const data: TimeSeriesData = {
    series: [
      {
        name: 'latency',
        labels: {},
        values: [
          [1, 1500],
          [2, 0],
          [3, null]
        ]
      }
    ]
  };
  const spec = {
    yAxis: { format: { unit: 'seconds', decimalPlaces: 1 } },
    thresholds: { steps: [{ value: 500, color: 'red' }] }
  };
  const result = dashboardMetricPresentation(data, { kind: 'TimeSeriesChart', spec }, 'milliseconds');
  expect(result.data.series[0]!.values).toEqual([
    [1, 1.5],
    [2, 0],
    [3, null]
  ]);
  expect(result.panel?.spec).toMatchObject({ thresholds: { steps: [{ value: 0.5, color: 'red' }] } });
  expect(data.series[0]!.values[0]![1]).toBe(1500);
  expect(spec.thresholds.steps[0]!.value).toBe(500);
  expect(() => dashboardMetricPresentation(data, { kind: 'TimeSeriesChart', spec }, 'percent')).toThrow();
});

it.each([
  [undefined, 1700],
  ['milliseconds', 1.7]
] as const)('renders relative stat thresholds against the stored gauge maximum with source %s', (source, expected) => {
  const data: TimeSeriesData = { series: [] };
  const spec = {
    calculation: 'last-number',
    format: { unit: 'seconds' },
    thresholds: { mode: 'percent', max: 2000, steps: [{ value: 85, color: 'orange' }] }
  };
  const result = dashboardMetricPresentation(data, { kind: 'StatChart', spec }, source);
  expect(result.panel?.spec?.thresholds).toMatchObject({
    mode: 'absolute',
    steps: [{ value: expected, color: 'orange' }]
  });
  expect(spec.thresholds.steps[0]!.value).toBe(85);
});

it('uses the native multi-query gauge scale for relative stat steps without an explicit maximum', () => {
  const spec = { format: { unit: 'percent-decimal' }, thresholds: { mode: 'percent', steps: [{ value: 95 }] } };
  const result = dashboardMetricPresentation({ series: [] }, { kind: 'StatChart', spec }, 'percent', 0);
  expect(result.panel?.spec?.thresholds).toMatchObject({ mode: 'absolute', steps: [{ value: 0.95 }] });
});

it('scales a query on its own axis independently from the reference line on the first axis', () => {
  const data: TimeSeriesData = { series: [{ name: 'request', labels: {}, values: [[1, 1500]] }] };
  const options = {
    yAxis: { format: { unit: 'seconds' } },
    querySettings: [{ queryIndex: 1, format: { unit: 'minutes' } }],
    thresholds: { steps: [{ value: 500 }] }
  };
  const panel = { kind: 'TimeSeriesChart' as const, spec: options };
  expect(dashboardMetricPresentation(data, panel, 'milliseconds', 1).data.series[0]?.values).toEqual([[1, 0.025]]);
  expect(dashboardMetricPresentation(data, panel, 'milliseconds', 0).panel?.spec).toMatchObject({
    thresholds: { steps: [{ value: 0.5 }] }
  });
});

it('converts a saved view bound with the primary axis and preserves a second query scale and gap', () => {
  const data: TimeSeriesData = {
    series: [
      {
        name: 'latency',
        labels: {},
        values: [
          [1, -1500],
          [2, null],
          [3, 0]
        ]
      }
    ]
  };
  const spec = {
    metricView: { mode: 'chart', hidden: [], chart: { displayUnit: 'auto', min: -2500 } },
    yAxis: { min: -100, max: 6000, format: { unit: 'seconds', decimalPlaces: 2 } },
    querySettings: [{ queryIndex: 1, format: { unit: 'minutes' } }]
  };
  const panel = { kind: 'TimeSeriesChart' as const, spec };
  const primary = dashboardMetricPresentation(data, panel, 'milliseconds', 0);
  expect(primary.panel?.spec?.yAxis).toEqual({ min: -2.5, max: 6, format: spec.yAxis.format });
  expect(primary.data.series[0]?.values).toEqual([
    [1, -1.5],
    [2, null],
    [3, 0]
  ]);
  expect(dashboardMetricPresentation(data, panel, 'milliseconds', 1).data.series[0]?.values).toEqual([
    [1, -0.025],
    [2, null],
    [3, 0]
  ]);
  expect(spec.yAxis.min).toBe(-100);
});

it('rejects a view minimum above the saved maximum in automatic and fixed units', () => {
  const data: TimeSeriesData = { series: [{ name: 'latency', labels: {}, values: [[1, 500]] }] };
  const chart = { min: 2000 };
  const panel = { kind: 'TimeSeriesChart' as const, spec: { metricView: { chart }, yAxis: { max: 1000 } } };
  expect(() => dashboardMetricPresentation(data, panel, 'milliseconds', 0)).toThrow();
  expect(() => fixedMetricChart(data, panel, ['ms'], 's', chart)).toThrow();
});

it('takes the latest cumulative buckets for each histogram and keeps every heatmap sample', () => {
  const sample = (time: number, count: number): import('@perses-dev/spec').TimeSeriesHistogramTuple => [
    time,
    { count, sum: String(count), buckets: [[0, '1', '2', String(count)]] }
  ];
  const data: TimeSeriesData = {
    series: [
      { name: 'a', labels: {}, values: [], histograms: [sample(20, 5), sample(30, 0), sample(10, 2)] },
      { name: 'b', labels: {}, values: [], histograms: [sample(10, 1), sample(40, 9)] }
    ]
  };
  const presented = (kind: 'HistogramChart' | 'HeatMapChart') =>
    dashboardMetricPresentation(data, { kind, spec: {} }, undefined).data.series.map(s => s.histograms);
  expect(presented('HistogramChart')).toEqual([[sample(30, 0)], [sample(40, 9)]]);
  expect(presented('HeatMapChart')).toEqual([data.series[0]!.histograms, data.series[1]!.histograms]);
  expect(data.series[0]!.histograms).toHaveLength(3);
});

it('includes off-grid bucket times on the heatmap axis and bounds empty positions for sparse data', () => {
  const scale = { startMs: 1000, endMs: 4000, rangeMs: 3000, stepMs: 1000 };
  expect(generateCompleteTimestamps(scale, [3001, 1000])).toEqual([1000, 2000, 3000, 3001, 4000]);
  const rangeMs = 86_400_000;
  const ticks = generateCompleteTimestamps({ startMs: 1, endMs: rangeMs + 1, rangeMs, stepMs: 1_000 }, [40_002]);
  expect(ticks).toContain(40_002);
  expect(ticks.length).toBeLessThanOrEqual(1202);
});

const cjsTime = await vi.importActual<{ formatTime: typeof formatTime }>('@perses-dev/components/dist/cjs/model/time');
it.each([formatTime, cjsTime.formatTime])(
  'separates default significant digits and explicit decimal places across panels in either order',
  format => {
    const milliseconds = { unit: 'milliseconds' as const };
    expect(format(385, milliseconds)).toBe('385ms');
    expect(format(385, { ...milliseconds, decimalPlaces: 3 })).toBe('385.000ms');
    const seconds = { unit: 'seconds' as const };
    expect(format(11, { ...seconds, decimalPlaces: 3 })).toBe('11.000s');
    expect(format(11, seconds)).toBe('11s');
  }
);

it.each([formatTime, cjsTime.formatTime])(
  'keeps the magnitude of signed durations and the requested precision at zero',
  format => {
    const milliseconds = { unit: 'milliseconds' as const, decimalPlaces: 2 };
    expect(format(-125, milliseconds)).toBe('-125.00ms');
    expect(format(0, milliseconds)).toBe('0.00ms');
    expect(format(0, { unit: 'milliseconds' })).toBe('0s');
  }
);
