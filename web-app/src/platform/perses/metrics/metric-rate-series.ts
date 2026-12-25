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

import type { MetricRateFunction } from '@/shared/query-context/metric-series-function';
import { binary64Units, roundedBinary64 } from './metric-sample-total';
import { rollupOutputStep } from './metric-rollup-plan';
import type { MetricQueryRow } from './metric-plan';
import { commonBucketEdges, metricNumber, metricPoints, type MetricSeries } from './metric-series';

function rateUnit(name: MetricRateFunction, unit?: string) {
  if (name === 'dt') return 's';
  if (!unit || name === 'diff' || name === 'monotonic_diff') return unit;
  const period = name === 'per_hour' ? 'h' : name === 'per_minute' ? 'min' : 's';
  return (unit.includes('/') ? '(' + unit + ')' : unit) + '/' + period;
}

function calendarBucketSeconds(edges: number[] | undefined, time: number) {
  const index = edges?.indexOf(time) ?? -1;
  const end = index >= 0 ? edges?.[index + 1] : undefined;
  return end === undefined ? undefined : (end - time) / 1000;
}

function bucketSeconds(row: MetricQueryRow, series: MetricSeries, time: number) {
  const plan = row.rollupPlan;
  if (plan?.mode === 'calendar') return calendarBucketSeconds(series.bucketEdges, time);
  if (plan?.mode === 'moving') return plan.intervalSeconds;
  if (plan) return Number(rollupOutputStep(plan));
  return row.nestedRollup?.intervalSeconds ?? row.rollup?.intervalSeconds;
}

function delta(name: MetricRateFunction, value: number, previous: number, elapsedMillis: number) {
  const change = value - previous;
  if (name === 'diff') return change;
  if (name === 'monotonic_diff') return change > 0 ? change : null;
  // rateSeries has already checked that the timestamps increase.
  if (!Number.isSafeInteger(elapsedMillis)) return null;
  const periodMillis = name === 'per_minute' ? 60_000 : name === 'per_hour' ? 3_600_000 : 1000;
  if (change === 0 || elapsedMillis === periodMillis) return change;
  const scaled = change * periodMillis;
  // Integer readings with an exactly represented numerator need only the final division.
  if (Number.isInteger(value) && Number.isInteger(previous) && Number.isSafeInteger(scaled))
    return scaled / elapsedMillis;
  const units = binary64Units(value) - binary64Units(previous);
  return roundedBinary64(units * BigInt(periodMillis), BigInt(elapsedMillis));
}

export function rateSeries(
  name: MetricRateFunction,
  series: MetricSeries,
  rows: MetricQueryRow[]
): MetricSeries | undefined {
  const points: Array<[number, number | null]> = [];
  let previous: { time: number; value: number } | undefined;
  for (const point of series.points) {
    const time = metricNumber(point[0]);
    if (time === undefined) continue;
    const value = metricNumber(point[1]);
    let result: number | null = null;
    if (value !== undefined) {
      if (name === 'throughput') {
        const widths = rows.map(row => bucketSeconds(row, series, time));
        const width = widths[0];
        if (!width || widths.some(item => item !== width)) return undefined;
        result = value / width;
      } else if (previous && time > previous.time) {
        result = delta(name, value, previous.value, time - previous.time);
      }
      previous = { time, value };
    }
    points.push([time, Number.isFinite(result) ? result : null]);
  }
  return { ...series, points, unit: rateUnit(name, series.unit), allowsGaps: true };
}

export function elapsedSeries(series: MetricSeries[]): MetricSeries[] {
  const times = [...new Set(series.flatMap(s => metricPoints(s).map(p => p.timestamp)))].sort((a, b) => a - b);
  if (!times.length) return [];
  return [
    {
      key: 'dt',
      name: 'dt',
      labels: {},
      unit: 's',
      bucketEdges: commonBucketEdges(series),
      allowsGaps: true,
      points: times.map((time, index) => [time, index ? (time - times[index - 1]!) / 1000 : null])
    }
  ];
}
