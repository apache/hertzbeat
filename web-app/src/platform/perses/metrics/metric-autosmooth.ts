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

import { binary64Units, roundedBinary64 } from './metric-sample-total';
import { metricNumber, type MetricSeries } from './metric-series';

const maxSpan = 32;
const kurtosisRetention = 0.9;

function moments(values: number[]) {
  const n = values.length;
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  const meanChange = (values[n - 1]! - values[0]!) / (n - 1);
  let second = 0,
    fourth = 0,
    roughness = 0;
  for (const [i, value] of values.entries()) {
    const squared = (value - mean) ** 2;
    second += squared;
    fourth += squared * squared;
    if (i) roughness += (value - values[i - 1]! - meanChange) ** 2;
  }
  return { roughness: Math.sqrt(roughness / (n - 1)), kurtosis: second === 0 ? 1 : (n * fourth) / second ** 2 };
}

const trendTolerance = 64 * Number.EPSILON;

function followsTimeTrend(values: number[], times: number[]) {
  const first = values[0]!;
  const change = values[values.length - 1]! - first;
  const duration = times[times.length - 1]! - times[0]!;
  return values.every((value, i) => {
    const position = (times[i]! - times[0]!) / duration;
    return Math.abs(value - (first + position * change)) <= trendTolerance;
  });
}

function scoringRun(values: number[], times: number[]) {
  if (values.length < 5) return undefined;
  const min = values.reduce((a, b) => Math.min(a, b));
  const max = values.reduce((a, b) => Math.max(a, b));
  if (min === max) return undefined;
  const center = min / 2 + max / 2;
  const scale = Math.max(max - center, center - min);
  const normalized = values.map(v => (v - center) / scale);
  const original = moments(normalized);
  // An affine run has no roughness to reduce; normalization keeps the test independent of units.
  if (original.roughness <= trendTolerance || followsTimeTrend(normalized, times)) return undefined;
  const prefix = [0];
  for (const value of normalized) prefix.push(prefix[prefix.length - 1]! + value);
  return { ...original, prefix, length: values.length };
}

type Run = NonNullable<ReturnType<typeof scoringRun>>;

function scoringRuns(series: MetricSeries[]) {
  const runs: Run[] = [];
  for (const item of series) {
    let values: number[] = [];
    let times: number[] = [];
    function finish() {
      const run = scoringRun(values, times);
      if (run) runs.push(run);
      values = [];
      times = [];
    }
    for (const [time, raw] of item.points) {
      const value = metricNumber(raw);
      if (value === undefined) finish();
      else {
        times.push(Number(time));
        values.push(value);
      }
    }
    finish();
  }
  return runs;
}

function improvement(runs: Run[], span: number) {
  let score = 0;
  for (const run of runs) {
    const count = run.length - span + 1;
    if (run.length < 2 * span || count < 4) continue;
    const means = Array.from({ length: count }, (_, i) => (run.prefix[i + span]! - run.prefix[i]!) / span);
    const candidate = moments(means);
    if (candidate.kurtosis < kurtosisRetention * run.kurtosis) return -Infinity;
    score += run.length * (1 - candidate.roughness / run.roughness);
  }
  return score;
}

function sharedSpan(series: MetricSeries[]) {
  const runs = scoringRuns(series);
  const longest = runs.reduce((n, run) => Math.max(n, run.length), 0);
  const tolerance = 1e-12 * runs.reduce((n, run) => n + run.length, 0);
  let chosen = 1,
    best = 0;
  for (let span = 2; span <= Math.min(maxSpan, Math.floor(longest / 2)); span++) {
    const score = improvement(runs, span);
    if (score > best + tolerance) {
      chosen = span;
      best = score;
    }
  }
  return chosen;
}

function trailingMean(series: MetricSeries, span: number): MetricSeries {
  const window: bigint[] = [];
  let sum = 0n;
  const points = series.points.map(([time, raw]) => {
    const value = metricNumber(raw);
    if (value === undefined) {
      window.length = 0;
      sum = 0n;
      return [time, null];
    }
    const sample = binary64Units(value);
    window.push(sample);
    sum += sample;
    if (window.length > span) sum -= window.shift()!;
    const mean = roundedBinary64(sum, BigInt(window.length));
    return [time, Number.isFinite(mean) ? mean : null];
  });
  return { ...series, sampleOrigins: undefined, points };
}

export function autoSmoothSeries(series: MetricSeries[]) {
  const span = sharedSpan(series);
  return span === 1 ? series.map(s => ({ ...s, sampleOrigins: undefined })) : series.map(s => trailingMean(s, span));
}
