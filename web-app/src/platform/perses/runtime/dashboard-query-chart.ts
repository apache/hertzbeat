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
import type { TimeSeriesData } from '@perses-dev/spec';
import type { MetricView } from '../metrics/metric-view';
import { fixedMetricChart } from './dashboard-metric-presentation';

export type DashboardChartQuery = { data: TimeSeriesData; units: (string | undefined)[] };
type Chart = NonNullable<MetricView['chart']>;

export function presentDashboardQueryChart(
  rows: DashboardChartQuery[],
  options: Record<string, unknown>,
  chart: Chart
) {
  const series = rows.flatMap(row => row.data.series);
  const target = chart.displayUnit;
  if (!target || target === 'auto' || !series.length)
    return snapshotStyle(
      rows.map(row => row.data),
      options,
      chart
    );

  const fixed = fixedMetricChart(
    { series },
    { kind: 'TimeSeriesChart', spec: options },
    rows.flatMap(row => row.units),
    target,
    chart
  );
  if (!fixed) return null;
  // Perses uses the original query index for overrides. Empty query frames also occupy an index.
  let offset = 0;
  const samples = rows.map(({ data }) => {
    const start = offset;
    offset += data.series.length;
    return { ...data, series: fixed.data.series.slice(start, offset) };
  });
  return snapshotStyle(samples, fixed.panel.spec, chart);
}

function snapshotStyle(samples: TimeSeriesData[], options: Record<string, unknown>, chart: Chart) {
  const visual: Record<string, unknown> = { ...(options.visual as object | undefined) };
  if (chart.display) visual.display = chart.display;
  if (visual.display !== 'bar') {
    if (chart.lineStyle) visual.lineStyle = chart.lineStyle;
    if (chart.lineWidth) visual.lineWidth = chart.lineWidth;
  }
  if (chart.palette) visual.palette = { mode: 'categorical' };
  const styled: Record<string, unknown> = { ...options, visual };
  if (chart.legend !== undefined)
    styled.legend = chart.legend ? (options.legend ?? { position: 'bottom', size: 'small' }) : undefined;
  return {
    samples,
    options: styled,
    consistentSeries: chart.palette === 'consistent' ? samples.flatMap(sample => sample.series) : undefined
  };
}
