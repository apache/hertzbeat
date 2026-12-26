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

import type { ExactTimeWindow } from '@/shared/query-context';
import type { ForecastBand, MetricForecast } from '@/shared/query-context/metric-forecast-function';
import type { MetricFormulaResult, MetricSourceResult } from './metric-composition';
import { forecastPoints } from './metric-forecast-model';
import { measuredMetricHistory } from './metric-measured-history';
import type { MetricQueryRow } from './metric-plan';
import { metricLabelIdentity, type MetricSeries } from './metric-series';

const bands: ForecastBand[] = ['lower', 'estimate', 'upper'];

function project(id: string, series: MetricSeries, settings: MetricForecast, window: ExactTimeWindow, fixed?: number) {
  const points = forecastPoints(series, settings, window, fixed);
  return bands.map(forecastBand => {
    const name = id + '.forecast.' + forecastBand;
    return {
      refId: id,
      key: id + '.' + forecastBand + ':' + metricLabelIdentity(series),
      name,
      alias: name,
      labels: series.labels,
      unit: series.unit,
      forecastBand,
      points: points.map(p => [p.time, p[forecastBand]])
    };
  });
}

export function forecastFormula(
  formula: { id: string; expression: string },
  settings: MetricForecast,
  window: ExactTimeWindow | undefined,
  row: MetricQueryRow | undefined,
  sources: MetricSourceResult[],
  observations: MetricSourceResult[]
): MetricFormulaResult {
  const { id, expression } = formula;
  const input =
    row &&
    measuredMetricHistory(
      row,
      sources.find(s => s.refId === row.refId),
      observations.find(s => s.refId === row.refId)
    );
  if (!input || !window) return { id, expression, state: 'unavailable', reason: 'samples', series: [] };
  if (!input.series.length) return { id, expression, state: 'empty', series: [] };
  const series = input.series.flatMap(s => project(id, s, settings, window, input.fixed));
  if (!series.some(s => s.points.some(([, value]) => value !== null)))
    return { id, expression, state: 'unavailable', reason: 'samples', series: [] };
  return { id, expression, state: 'ready', series };
}
