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
import { huberLine } from './metric-huber';
import { metricPoints, type MetricSeries } from './metric-series';

const horizon = 6;
const periods = { hourly: 3_600_000, daily: 86_400_000, weekly: 604_800_000 };
type Sample = { timestamp: number; value: number };
type Estimates = Record<ForecastBand, number | null>;
const missing: Estimates = { lower: null, estimate: null, upper: null };

function scaleOf(values: number[]) {
  const min = values.reduce((a, b) => Math.min(a, b));
  const max = values.reduce((a, b) => Math.max(a, b));
  const center = Number.isFinite(max - min) ? min + (max - min) / 2 : min / 2 + max / 2;
  return { center, scale: Math.max(max - center, center - min) };
}

function finite(value: number) {
  return Number.isFinite(value) ? value : null;
}

function bands(mean: number, deviation: number, multiplier: number, center: number, scale: number): Estimates {
  function restore(y: number) {
    let v = center + scale * y;
    if (!Number.isFinite(v)) v = 2 * (center / 2 + (scale / 2) * y);
    return v;
  }
  const estimate = restore(mean);
  const radius = deviation * multiplier;
  // Multiplying a normalized deviation first can overflow even for a small measured unit.
  const bound = (sign: number) =>
    Number.isFinite(radius) ? restore(mean + sign * radius) : estimate + sign * (scale * deviation) * multiplier;
  return { estimate: finite(estimate), lower: finite(bound(-1)), upper: finite(bound(1)) };
}

function linear(samples: Sample[], deviations: number) {
  if (samples.length < 3) return () => missing;
  const first = samples[0]!.timestamp;
  const width = samples[samples.length - 1]!.timestamp - first;
  const xs = samples.map(p => (p.timestamp - first) / width);
  const { center, scale } = scaleOf(samples.map(p => p.value));
  if (!scale) return () => bands(0, 0, deviations, center, 0);
  const ys = samples.map(p => (p.value - center) / scale);
  const { slope, intercept } = huberLine(xs, ys);
  const squaredResiduals = ys.reduce((sum, y, i) => sum + (y - (intercept + slope * xs[i]!)) ** 2, 0);
  const deviation = Math.sqrt(squaredResiduals / (ys.length - 2));
  return (time: number) => bands(intercept + slope * ((time - first) / width), deviation, deviations, center, scale);
}

function seasonal(samples: Sample[], next: number, season: number, deviations: number) {
  const phases = new Map<number, number[]>();
  for (const { timestamp, value } of samples) {
    if (timestamp < next - 6 * season) continue;
    const phase = timestamp % season;
    const values = phases.get(phase) ?? [];
    values.push(value);
    phases.set(phase, values);
  }
  return (time: number) => {
    const values = phases.get(time % season);
    if (!values || values.length < 2) return missing;
    const { center, scale } = scaleOf(values);
    if (!scale) return bands(0, 0, deviations, center, 0);
    const ys = values.map(y => (y - center) / scale);
    const mean = ys.reduce((a, b) => a + b) / ys.length;
    const variance = ys.reduce((sum, y) => sum + (y - mean) ** 2, 0) / (ys.length - 1);
    return bands(mean, Math.sqrt(variance), deviations, center, scale);
  };
}

function interval(samples: Sample[], fixed?: number) {
  const deltas = samples.slice(1).map((p, i) => p.timestamp - samples[i]!.timestamp);
  if (!deltas.length) return undefined;
  const step = fixed ?? deltas.reduce((a, b) => Math.min(a, b));
  if (fixed === undefined && deltas.filter(delta => delta === step).length < 2) return undefined;
  return Number.isSafeInteger(step) && step > 0 && deltas.every(d => d > 0 && d % step === 0) ? step : undefined;
}

/** Forecasts on the measured clock. Missing phases remain explicit in all three output series. */
export function forecastPoints(series: MetricSeries, options: MetricForecast, window: ExactTimeWindow, fixed?: number) {
  const samples = metricPoints(series)
    .filter(p => Number.isSafeInteger(p.timestamp) && p.timestamp >= window.from && p.timestamp <= window.to)
    .sort((a, b) => a.timestamp - b.timestamp);
  const step = interval(samples, fixed);
  const last = samples.at(-1)?.timestamp;
  if (
    !step ||
    last === undefined ||
    last + step <= window.to ||
    !Number.isFinite(new Date(last + horizon * step).getTime())
  )
    return [];
  const next = last + step;
  const season = options.algorithm === 'seasonal' ? periods[options.seasonality] : 0;
  if (season && (season % step !== 0 || window.to - window.from + 1 < 2 * season)) return [];
  const predict = season ? seasonal(samples, next, season, options.deviations) : linear(samples, options.deviations);
  return Array.from({ length: horizon }, (_, i) => {
    const time = next + i * step;
    return { time, ...predict(time) };
  });
}
