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

import type { HistogramSamples } from '../metrics/native-histogram';
import type { TimeSeriesData, TimeSeriesHistogramTuple, BucketTuple } from '@perses-dev/spec';

import type { AnomalyBand } from '@/shared/query-context/metric-anomaly-function';
import type { ExactTimeWindow } from '@/shared/query-context';

export type HertzBeatTimeSeries = {
  anomalyBand?: AnomalyBand;
  collectionIntervalMs?: number;
  histograms?: HistogramSamples | undefined;
  displayName?: string;
  key: string;
  name: string;
  labels: Record<string, string>;
  points: Array<{ timestamp: number; value: number | null }>;
};

export function toPersesTimeSeriesData(
  series: HertzBeatTimeSeries[],
  requestedWindow?: ExactTimeWindow,
  collectionTimes = false
): TimeSeriesData {
  const timeRange = resolveTimeRange(series, requestedWindow);
  return {
    timeRange: { start: new Date(timeRange.from), end: new Date(timeRange.to) },
    // Native monitors collect independently. A step beyond this window prevents
    // Perses from padding the samples onto a single regular time grid.
    stepMs: collectionTimes ? timeRange.to - timeRange.from + 1 : resolveStepMs(series),
    series: series.map(item => ({
      name: item.key,
      formattedName: item.displayName ?? formatSeriesName(item),
      labels: item.labels,
      ...(item.anomalyBand && { anomalyBand: item.anomalyBand }),
      ...(item.histograms && {
        histograms: item.histograms.map(({ timestamp, histogram }): TimeSeriesHistogramTuple => [
          timestamp / 1000,
          {
            count: histogram.count,
            sum: histogram.sum,
            buckets: histogram.buckets.map(({ rule, lower, upper, count }): BucketTuple => [
              rule,
              lower,
              upper,
              String(count)
            ])
          }
        ])
      }),
      values: collectionTimes ? collectedValues(item) : item.points.map(point => [point.timestamp, point.value])
    }))
  };
}

function collectedValues(series: HertzBeatTimeSeries): Array<[number, number | null]> {
  const values: Array<[number, number | null]> = [];
  const interval = series.collectionIntervalMs;
  let previous: number | undefined;
  for (const { timestamp, value } of series.points) {
    if (interval && previous !== undefined && timestamp - previous > interval * 1.5) {
      values.push([previous + interval, null]);
    }
    values.push([timestamp, value]);
    previous = timestamp;
  }
  return values;
}

export function resolvePersesTimeWindow(
  series: HertzBeatTimeSeries[],
  requestedWindow?: ExactTimeWindow
): ExactTimeWindow {
  return resolveTimeRange(series, requestedWindow);
}

function resolveTimeRange(series: HertzBeatTimeSeries[], requestedWindow?: ExactTimeWindow): ExactTimeWindow {
  if (isValidWindow(requestedWindow)) return requestedWindow;
  let from = Number.POSITIVE_INFINITY;
  let observedTo = Number.NEGATIVE_INFINITY;
  for (const item of series) {
    for (const point of item.points) {
      if (!Number.isFinite(point.timestamp)) continue;
      if (point.timestamp < from) from = point.timestamp;
      if (point.timestamp > observedTo) observedTo = point.timestamp;
    }
  }
  if (!Number.isFinite(from)) {
    const now = Date.now();
    return { from: now - 30 * 60 * 1000, to: now };
  }
  return { from, to: observedTo > from ? observedTo : from + 1 };
}

function resolveStepMs(series: HertzBeatTimeSeries[]) {
  let smallestStep = Number.POSITIVE_INFINITY;
  for (const item of series) {
    for (let index = 1; index < item.points.length; index += 1) {
      const current = item.points[index];
      const previous = item.points[index - 1];
      if (!current || !previous) continue;
      const difference = current.timestamp - previous.timestamp;
      if (difference > 0 && Number.isFinite(difference) && difference < smallestStep) smallestStep = difference;
    }
  }
  return Number.isFinite(smallestStep) ? smallestStep : 15_000;
}

function formatSeriesName(series: HertzBeatTimeSeries) {
  const labels = Object.entries(series.labels)
    .filter(([name]) => name !== '__name__')
    .map(([name, value]) => `${name}=${JSON.stringify(value)}`)
    .join(', ');
  return labels ? `${series.name}{${labels}}` : series.name;
}

function isValidWindow(window: ExactTimeWindow | undefined): window is ExactTimeWindow {
  return Boolean(
    window &&
    Number.isSafeInteger(window.from) &&
    Number.isSafeInteger(window.to) &&
    window.from > 0 &&
    window.to > window.from
  );
}
