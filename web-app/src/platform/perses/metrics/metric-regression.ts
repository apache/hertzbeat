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

import type { MetricRegressionFunction } from '@/shared/query-context/metric-series-function';
import { autoSmoothSeries } from './metric-autosmooth';
import type { MetricSourceResult } from './metric-composition';
import { evaluateMetricExpression } from './metric-expression';
import type { MetricFormulaNode } from './metric-formula';
import { huberLine } from './metric-huber';
import type { MetricQueryRow } from './metric-plan';
import { binary64Units, metricSampleTotal, roundedBinary64 } from './metric-sample-total';
import { metricPoints, type MetricSeries } from './metric-series';

const maxSegments = 8;
const minSegmentSamples = 2;
const minimumGainFraction = 0.05;

function nextSplit(edges: number[], sums: number[], originalError: number) {
  let best = originalError * minimumGainFraction;
  const tolerance = 64 * Number.EPSILON * originalError;
  let split: number | undefined;
  for (let i = 1; i < edges.length; i++) {
    const lo = edges[i - 1]!,
      hi = edges[i]!;
    for (let cut = lo + minSegmentSamples; cut <= hi - minSegmentSamples; cut++) {
      const left = (sums[cut]! - sums[lo]!) / (cut - lo);
      const right = (sums[hi]! - sums[cut]!) / (hi - cut);
      const gain = (((cut - lo) * (hi - cut)) / (hi - lo)) * (left - right) ** 2;
      if (gain > best + tolerance) {
        best = gain;
        split = cut;
      }
    }
  }
  return split;
}

function piecewise(values: number[], original: number[]) {
  const sums = [0];
  for (const v of values) sums.push(sums[sums.length - 1]! + v);
  const mean = sums[values.length]! / values.length;
  const originalError = values.reduce((s, v) => s + (v - mean) ** 2, 0);
  const edges = [0, values.length];
  while (edges.length - 1 < maxSegments) {
    const cut = nextSplit(edges, sums, originalError);
    if (cut === undefined) break;
    edges.push(cut);
    edges.sort((a, b) => a - b);
  }
  const out = new Array<number>(values.length);
  for (let i = 1; i < edges.length; i++) {
    const start = edges[i - 1]!,
      end = edges[i]!;
    out.fill(metricSampleTotal(original.slice(start, end), true), start, end);
  }
  return out;
}

type Clipping = { signs: number[]; delta: number };

// Solve the two normal equations before rounding any fitted value. Huber's clipped
// observations contribute a fixed signed residual to each equation.
function lineValues(times: number[], values: number[], clipping?: Clipping) {
  const ticks = times.every(Number.isSafeInteger) ? BigInt : binary64Units;
  const origin = ticks(times[0]!);
  const xs = times.map(t => ticks(t) - origin);
  let count = 0n,
    sumX = 0n,
    sumXX = 0n,
    sumY = 0n,
    sumXY = 0n;
  const delta = binary64Units(clipping?.delta ?? 0);
  for (const [i, x] of xs.entries()) {
    const sign = clipping?.signs[i] ?? 0;
    const y = sign === 0 ? binary64Units(values[i]!) : BigInt(sign) * delta;
    if (sign === 0) {
      count++;
      sumX += x;
      sumXX += x * x;
    }
    sumY += y;
    sumXY += x * y;
  }
  const determinant = count * sumXX - sumX * sumX;
  if (determinant === 0n) return undefined;
  const intercept = sumY * sumXX - sumX * sumXY;
  const slope = count * sumXY - sumX * sumY;
  return xs.map(x => roundedBinary64(intercept + slope * x, determinant));
}

function predictions(name: MetricRegressionFunction, times: number[], values: number[]) {
  if (name === 'trend_line') return lineValues(times, values) ?? [];
  let min = values[0]!,
    max = min;
  for (const v of values) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  if (min === max || (values.length === 2 && name !== 'piecewise_constant')) return values;
  const center = Number.isFinite(max - min) ? min + (max - min) / 2 : max / 2 + min / 2;
  const scale = Math.max(max - center, center - min);
  const ys = values.map(v => (v - center) / scale);
  if (name === 'piecewise_constant') return piecewise(ys, values);
  const width = times[times.length - 1]! - times[0]!;
  const xs = times.map(t => (t - times[0]!) / width);
  const line = huberLine(xs, ys);
  const fitted = xs.map(x => line.intercept + line.slope * x);
  const signs = ys.map((y, i) => {
    const residual = y - fitted[i]!;
    return Math.abs(residual) > line.delta ? Math.sign(residual) : 0;
  });
  const threshold = line.delta * scale;
  const exact = Number.isFinite(threshold) && lineValues(times, values, { signs, delta: threshold });
  if (exact) return exact;
  // A flat Huber minimum can have fewer than two inliers. Keep the optimizer's solution.
  return fitted.map(y => {
    const restored = center + scale * y;
    return Number.isFinite(restored) ? restored : 2 * (center / 2 + (scale / 2) * y);
  });
}

function fittedSeries(name: MetricRegressionFunction, series: MetricSeries): MetricSeries {
  // Expression evaluation has already ordered and deduplicated the group's timestamps.
  const samples = metricPoints(series);
  const times = samples.map(p => p.timestamp);
  const fit =
    samples.length >= 2
      ? predictions(
          name,
          times,
          samples.map(p => p.value)
        )
      : [];
  const byTime = new Map(times.map((t, i) => [t, fit[i]]));
  const points = series.points.map(([time]) => {
    const value = byTime.get(Number(time));
    return [time, Number.isFinite(value) ? value : null];
  });
  return { ...series, points };
}

export function evaluateMetricWindowFunction(
  name: MetricRegressionFunction | 'autosmooth',
  operand: MetricFormulaNode,
  sources: MetricSourceResult[],
  rows: MetricQueryRow[]
) {
  const result = evaluateMetricExpression('operand', operand, sources, rows);
  if (result.state === 'unavailable' || result.reason === 'labels')
    return { reason: result.reason ?? ('source' as const) };
  if (result.series.some(s => s.histograms)) return { reason: 'samples' as const };
  return {
    series: name === 'autosmooth' ? autoSmoothSeries(result.series) : result.series.map(s => fittedSeries(name, s))
  };
}
