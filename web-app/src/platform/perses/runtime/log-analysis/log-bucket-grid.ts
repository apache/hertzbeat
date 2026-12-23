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

import { createContext } from 'react';
import type { TimeSeriesData, TimeSeriesValueTuple } from '@perses-dev/spec';
import { validLogIntervalGrid } from '../../logs/log-interval';

export const LogBucketIntervalContext = createContext<number | undefined>(undefined);

export function logBucketChartData(data: TimeSeriesData, intervalMs: number): TimeSeriesData {
  if (!data.timeRange) return data;
  const start = data.timeRange.start.valueOf();
  const end = data.timeRange.end.valueOf();
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    end < start ||
    !validLogIntervalGrid({ start, end }, intervalMs)
  )
    throw new RangeError('Invalid log bucket grid');
  const first = Math.floor(start / intervalMs) * intervalMs;
  // All groups share the visible bucket centers so sparse series use the same tooltip positions.
  const grid: Array<[number, number]> = [];
  for (let bucket = first; bucket <= end; bucket += intervalMs) {
    const left = Math.max(start, bucket);
    const right = Math.min(end, bucket + intervalMs);
    grid.push([bucket, left + Math.floor((right - left) / 2)]);
  }
  return {
    ...data,
    stepMs: intervalMs,
    series: data.series.map(series => {
      const byStart = new Map(series.values);
      return {
        ...series,
        hertzbeatLogBucketGrid: true,
        values: grid.map(([bucket, center]): TimeSeriesValueTuple => [center, byStart.get(bucket) ?? null])
      };
    })
  };
}
