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

import { metricAxisDataExtent, type MetricAxisDomain } from './metric-axis-domain';
import { metricAxisScaleValid } from './metric-axis-scale';
import { metricDisplayScale } from './metric-display-unit';
import { metricNumber, metricPoints, type MetricSeries } from './metric-series';
import type { MetricView } from './metric-view';

export function metricChartScaleValid(
  series: MetricSeries[],
  domain: MetricAxisDomain | undefined,
  display?: 'line' | 'bar'
) {
  return metricAxisScaleValid(
    domain ?? {},
    metricAxisDataExtent(series.flatMap(item => metricPoints(item).map(point => point.value))),
    display === 'bar'
  );
}

// Keep samples, saved limits and exports in the reported unit. Only the plotted copy is scaled.
export function metricChartPresentation(series: MetricSeries[], view: MetricView | undefined) {
  const chart = view?.chart;
  const unit = chart?.displayUnit;
  if (!series.length || !view || !['chart', 'split'].includes(view.mode) || !unit || ['auto', 'source'].includes(unit))
    return { series, chart };
  const scale = metricDisplayScale(
    series.map(item => item.unit),
    unit
  );
  if (scale === undefined) return undefined;
  const scaled = scaledSeries(series, unit, scale);
  if (!scaled) return undefined;
  return {
    series: scaled,
    chart: {
      ...chart,
      min: chart.min === undefined ? undefined : chart.min * scale,
      max: chart.max === undefined ? undefined : chart.max * scale
    }
  };
}

function scaledSeries(series: MetricSeries[], unit: string, scale: number) {
  const scaled: MetricSeries[] = [];
  for (const item of series) {
    const points = [];
    for (const point of item.points) {
      const value = metricNumber(point[1]);
      if (value === undefined) {
        points.push(point);
        continue;
      }
      const next = value * scale;
      if (!Number.isFinite(next)) return undefined;
      points.push([point[0], next, ...point.slice(2)]);
    }
    scaled.push({ ...item, points, unit });
  }
  return scaled;
}
