/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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
import type { MetricAnomalies } from '@/shared/query-context/metric-anomaly-function';
import { metricDayMs } from '@/shared/time/metric-calendar-range';
import { metricPointsPerSeries } from './metric-rollup-plan';
import { anomalyLookback } from './metric-anomaly-model';

/** Inclusive, complete native buckets strictly before the first visible bucket. */
export function anomalyHistoryWindows(
  window: ExactTimeWindow,
  settings: MetricAnomalies,
  anchor: number,
  step?: number,
  maxSpan = metricDayMs
) {
  const { period, lag } = anomalyLookback(settings, step);
  if (step && period % step !== 0) return;
  const stride = step ?? 1;
  const floor = (t: number) => anchor + Math.floor((t - anchor) / stride) * stride;
  const start = floor(window.from);
  const end = floor(window.to) + stride - 1;
  const ranges: ExactTimeWindow[] = [];
  const earliest = period ? Math.max(1, start - 6 * period) : 1;
  for (let cycle = period ? 6 : 0; cycle >= 0; cycle--) {
    const from = Math.max(earliest, start - cycle * period - lag);
    const to = Math.min(start - 1, end - cycle * period);
    if (from >= to) continue;
    const last = ranges.at(-1);
    if (last && from <= last.to + 1) last.to = Math.max(last.to, to);
    else ranges.push({ from, to });
  }
  return boundedReads(ranges, stride, maxSpan, Boolean(step));
}

function boundedReads(ranges: ExactTimeWindow[], stride: number, maxSpan: number, fixed: boolean) {
  // Split on native bucket boundaries. Respect both the native input-window and per-series point limits.
  if (stride > maxSpan) return;
  const chunk = fixed ? Math.min(metricPointsPerSeries, Math.floor(maxSpan / stride)) * stride : maxSpan;
  // Raw reads include both endpoints. Adjacent reads share a timestamp that collectSamples deduplicates.
  const span = fixed ? chunk - 1 : chunk;
  const reads: ExactTimeWindow[] = [];
  for (const range of ranges) {
    for (let from = range.from; from < range.to; from += chunk) {
      const to = Math.min(range.to, from + span);
      if (to <= from || reads.length >= 16) return;
      reads.push({ from, to });
    }
  }
  return reads;
}
