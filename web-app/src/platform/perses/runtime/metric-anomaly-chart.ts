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

import type { TimeSeries } from '@perses-dev/spec';
import { CustomChart, type CustomSeriesOption } from 'echarts/charts';
import { use as registerCharts, type EChartsCoreOption } from 'echarts/core';

import type { AnomalyBand } from '@/shared/query-context/metric-anomaly-function';

registerCharts([CustomChart]);

type Boundary = TimeSeries & { anomalyBand?: AnomalyBand };
type VisibleSeries = {
  sourceSeries?: Boundary;
  queryIndex?: number;
  values: TimeSeries['values'];
};
type ChartLine = { type?: string; datasetIndex?: number; stack?: string; yAxisIndex?: number };
type Bounds = { axis: number; lower?: TimeSeries['values']; upper?: TimeSeries['values'] };

export function hasAnomalyEdge(series: Boundary) {
  return series.anomalyBand !== undefined;
}

// Match the timestamps actually shown by Perses. An absent or null sample
// on either edge splits the polygon, even when the other series is dense.
function segments(lower: TimeSeries['values'], upper: TimeSeries['values']) {
  const data: number[][] = [];
  let previous: number[] | undefined;
  let i = 0;
  let j = 0;
  while (i < lower.length && j < upper.length) {
    const [start, low] = lower[i]!;
    const [end, high] = upper[j]!;
    if (start !== end) {
      if (start < end) i++;
      else j++;
      previous = undefined;
      continue;
    }
    i++;
    j++;
    if (low === null || high === null || !Number.isFinite(low) || !Number.isFinite(high)) {
      previous = undefined;
      continue;
    }
    const point = [start, low, high];
    if (previous && previous[0]! < start) data.push([...previous, ...point]);
    previous = point;
  }
  return data;
}

function shading({ axis, lower, upper }: Bounds): CustomSeriesOption[] {
  if (!lower || !upper) return [];
  const data = segments(lower, upper);
  if (!data.length) return [];
  return [
    {
      type: 'custom',
      yAxisIndex: axis,
      silent: true,
      clip: true,
      z: 1,
      encode: { x: [0, 3], y: [1, 2, 4, 5], tooltip: [] },
      tooltip: { show: false },
      data,
      renderItem: (_params, api) => ({
        type: 'polygon',
        shape: {
          points: [
            [0, 1],
            [3, 4],
            [3, 5],
            [0, 2]
          ].map(([x, y]) => api.coord([api.value(x!), api.value(y!)]))
        },
        style: { fill: '#9e9e9e', opacity: 0.22 }
      })
    }
  ];
}

// The dataset index is assigned after legend filtering. Read that selection,
// never the original query position or an editable legend label.
export function withAnomalyBands(option: EChartsCoreOption, visible: readonly VisibleSeries[]): EChartsCoreOption {
  if (!Array.isArray(option.series)) return option;
  const pairs = new Map<string, Bounds>();
  const lines = (option.series as ChartLine[]).map(line => {
    const item = line.datasetIndex === undefined ? undefined : visible[line.datasetIndex];
    const band = item?.sourceSeries?.anomalyBand;
    if (!band || item?.queryIndex === undefined) return line;
    const axis = line.yAxisIndex ?? 0;
    const key = JSON.stringify([item.queryIndex, axis, band.pair]);
    const bounds: Bounds = pairs.get(key) ?? { axis };
    bounds[band.edge] = item.values;
    pairs.set(key, bounds);
    const boundary = { ...line, type: 'line', connectNulls: false, areaStyle: { opacity: 0 }, showSymbol: false };
    delete boundary.stack;
    return boundary;
  });
  return pairs.size ? { ...option, series: [...lines, ...Array.from(pairs.values()).flatMap(shading)] } : option;
}
