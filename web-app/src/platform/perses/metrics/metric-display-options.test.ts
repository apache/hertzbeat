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

import { formatValue } from '@perses-dev/components';
import { expect, it } from 'vitest';
import { dashboardMetricPresentation, fixedMetricChart } from '../runtime/dashboard-metric-presentation';
import { parseMetricView, encodeMetricView } from './metric-view';

it('round trips palette and fixed display units alongside existing split and chart settings', () => {
  const view = {
    mode: 'split',
    hidden: ['b'],
    splitBy: 'rack',
    splitOrder: 'bottom',
    splitLimit: 4,
    chart: { display: 'bar', legend: false, min: -2500, max: 3000, palette: 'consistent', displayUnit: 's' }
  } as const;
  const parsed = parseMetricView(JSON.stringify(view));
  expect(JSON.parse(encodeMetricView(parsed))).toEqual(view);
  for (const chart of [{ palette: 'invalid' }, { displayUnit: 'arbitrary' }]) {
    expect(() => parseMetricView(JSON.stringify({ ...view, chart }))).toThrow();
  }
});

it('converts only a chart copy, including signed bounds, thresholds, labels and nulls', () => {
  const values: [number, number | null][] = [
    [1, -1500],
    [2, 0],
    [3, null],
    [4, 2250]
  ];
  const data = { series: [{ name: 'x', labels: {}, values }] };
  const spec = { yAxis: { min: -2000 }, thresholds: { steps: [{ value: 1500 }] } };
  const panel = { kind: 'TimeSeriesChart' as const, spec };
  const result = fixedMetricChart(data, panel, ['ms'], 's', { min: -3000, max: 4000 })!;
  expect(result.data.series[0]).toMatchObject({
    formattedName: 'x (s)',
    values: [
      [1, -1.5],
      [2, 0],
      [3, null],
      [4, 2.25]
    ]
  });
  expect(result.yDomain).toEqual({ min: -3, max: 4 });
  expect(result.panel.spec).toMatchObject({
    yAxis: { label: 's', min: -3, max: 4 },
    thresholds: { steps: [{ value: 1.5 }] }
  });
  expect(data.series[0]?.values[0]).toEqual([1, -1500]);
  expect(spec.yAxis.min).toBe(-2000);
  for (const units of [['By'], [undefined], ['ms', 'By'], ['ms', 's'], ['__proto__']]) {
    expect(fixedMetricChart(data, panel, units, 's')).toBeNull();
  }
});

it('keeps a small signed reading visible and rejects an unrepresentable fixed scale', () => {
  const values: [number, number | null][] = [[1, -0.1]];
  const data = { series: [{ name: 'x', labels: {}, values }] };
  const actual = fixedMetricChart(data, undefined, ['ms'], 's')!;
  const format = actual.panel.spec.yAxis.format;
  expect(formatValue(-0.0001, format)).not.toMatch(/^-?0(?:\.0+)?$/u);
  expect(() =>
    fixedMetricChart({ series: [{ name: 'x', labels: {}, values: [[1, Number.MIN_VALUE]] }] }, undefined, ['ms'], 's')
  ).toThrow();
  expect(() => fixedMetricChart(data, undefined, ['s'], 'ms', { max: Number.MAX_VALUE })).toThrow();
});

it.each([
  { yAxis: { format: { unit: 'seconds' } } },
  { querySettings: [{ queryIndex: 0, format: { unit: 'bytes' } }] }
])('requires source units for a saved physical time-series format', spec => {
  const data = { series: [{ name: 'unknown', labels: {}, values: [[1, 1] as [number, number]] }] };
  expect(() => dashboardMetricPresentation(data, { kind: 'TimeSeriesChart', spec }, undefined)).toThrow();
  expect(dashboardMetricPresentation({ series: [] }, { kind: 'TimeSeriesChart', spec }, undefined).data.series).toEqual(
    []
  );
  const decimal = dashboardMetricPresentation(
    data,
    { kind: 'TimeSeriesChart', spec: { yAxis: { format: { unit: 'decimal' } } } },
    undefined
  );
  expect(decimal.data).toEqual(data);
  expect(decimal.unit).toBeUndefined();
});

it('validates line appearance before opening or saving the chart', () => {
  const read = (chart: unknown) => parseMetricView(JSON.stringify({ mode: 'chart', hidden: [], chart }));
  for (const lineStyle of ['solid', 'dashed', 'dotted'])
    for (const lineWidth of [1, 2, 3]) {
      const chart = { lineStyle, lineWidth, legend: false, palette: 'consistent' };
      expect(parseMetricView(encodeMetricView(read(chart))).chart).toEqual(chart);
    }
  for (const chart of [
    { lineStyle: 'wave' },
    { lineWidth: 1.5 },
    { lineWidth: 0 },
    { lineWidth: 4 },
    { palette: 'unused' }
  ])
    expect(() => read(chart)).toThrow();
});
