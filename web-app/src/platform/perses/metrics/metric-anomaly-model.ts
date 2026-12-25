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

import type { MetricAnomalies } from '@/shared/query-context/metric-anomaly-function';
import { binary64Units, roundedBinary64 } from './metric-sample-total';

const hour = 3_600_000;
const periods = { hourly: hour, daily: 24 * hour, weekly: 168 * hour };
// Six phase offsets have pair separations 1..5. The grid also retains median and quartile fractions.
const grid = 1920n;
const one = 1n << 1074n;
type Level = { center: bigint; spread: bigint };
type Sample = { time: number; value: bigint };

export function anomalyLookback(settings: MetricAnomalies, step?: number) {
  if (settings.algorithm === 'basic') return { period: 0, lag: step ? 12 * step : hour };
  const period = periods[settings.seasonality];
  const lag = settings.algorithm === 'agile' ? Math.min(period, step ? 3 * step : hour) : 0;
  return { period, lag };
}

function quartile(sorted: bigint[], q: number) {
  const pos = q * (sorted.length - 1);
  const lo = sorted[Math.floor(pos / 4)]!;
  const hi = sorted[Math.ceil(pos / 4)]!;
  return lo + ((hi - lo) * BigInt(pos % 4)) / 4n;
}

function estimate(values: bigint[]): Level | undefined {
  if (values.length < 3) return;
  values.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { center: quartile(values, 2), spread: (quartile(values, 3) - quartile(values, 1)) * 100_000n };
}

function phaseLevel(time: number, period: number, samples: Map<number, bigint>, depth: number) {
  const phase: Sample[] = [];
  for (let lag = 1; lag <= depth; lag++) {
    const value = samples.get(time - lag * period);
    if (value !== undefined) phase.push({ time: lag, value });
  }
  if (phase.length < 3) return;
  const slopes = phase.flatMap((p, i) => phase.slice(i + 1).map(q => (p.value - q.value) / BigInt(q.time - p.time)));
  const slope = estimate(slopes)!.center;
  return estimate(phase.map(p => p.value + BigInt(p.time) * slope));
}

function agileLevel(phase: Level, residuals: bigint[]) {
  const ordered = residuals.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const correction = ordered.length ? quartile(ordered, 2) : 0n;
  const floor = (phase.center < 0n ? -phase.center : phase.center) * 1349n;
  return { center: phase.center + correction, spread: phase.spread < floor ? floor : phase.spread };
}

function limits(level: Level, width: bigint) {
  // Apply the empirical scale (IQR / 1.349) and multiplier before rounding either absolute edge.
  const denominator = 134900n * one;
  const center = level.center * denominator;
  const radius = level.spread * width;
  const lower = roundedBinary64(center - radius, denominator * grid);
  const upper = roundedBinary64(center + radius, denominator * grid);
  return Number.isFinite(lower) && Number.isFinite(upper) ? { lower, upper } : undefined;
}

function expectedLevel(
  settings: MetricAnomalies,
  recent: Sample[],
  time: number,
  period: number,
  samples: Map<number, bigint>
) {
  if (settings.algorithm === 'basic') return estimate(recent.map(p => p.value));
  const phase = phaseLevel(time, period, samples, 6);
  return (
    phase &&
    (settings.algorithm === 'agile'
      ? agileLevel(
          phase,
          recent.map(p => p.value)
        )
      : phase)
  );
}

export function anomalyEstimates(
  values: Map<number, number>,
  visible: Set<number>,
  settings: MetricAnomalies,
  step?: number
) {
  const { lag, period } = anomalyLookback(settings, step);
  const width = binary64Units(settings.bounds);
  const first = [...visible].reduce((a, b) => Math.min(a, b), Infinity);
  const samples = new Map<number, bigint>();
  let recent: Sample[] = [];
  // A null pair distinguishes a numerical limit from a timestamp without sufficient history.
  const bands = new Map<number, { lower: number; upper: number } | null>();
  for (const [time, value] of [...values].sort(([a], [b]) => a - b)) {
    recent = recent.filter(p => p.time >= time - lag);
    const scaled = binary64Units(value) * grid;
    if (visible.has(time)) {
      const level = expectedLevel(settings, recent, time, period, samples);
      if (level) bands.set(time, limits(level, width) ?? null);
    }
    if (settings.algorithm === 'basic') recent = [...recent.slice(-11), { time, value: scaled }];
    if (settings.algorithm === 'agile' && time >= first - lag) {
      // A lagged residual can itself be one season old. Five cycles keep its training inside the six-season budget.
      const level = phaseLevel(time, period, samples, 5);
      if (level) recent = [...recent.slice(-2), { time, value: scaled - level.center }];
    }
    samples.set(time, scaled);
  }
  return bands;
}
