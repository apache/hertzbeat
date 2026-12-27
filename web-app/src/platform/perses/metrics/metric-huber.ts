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

type Line = { intercept: number; slope: number };

const ascending = (a: number, b: number) => a - b;

function sortedMedian(values: number[]) {
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

function leastSquares(xs: number[], ys: number[]): Line {
  const mean = (v: number[]) => v.reduce((s, y) => s + y, 0) / v.length;
  const mx = mean(xs),
    my = mean(ys);
  let xx = 0,
    xy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i]! - mx;
    xx += dx * dx;
    xy += dx * (ys[i]! - my);
  }
  const slope = xy / xx;
  return { slope, intercept: my - slope * mx };
}

function clipped(residual: number, delta: number) {
  return Math.max(-delta, Math.min(delta, residual));
}

// At fixed slope the intercept score is monotone. A root lies within delta of the median.
function huberLocation(offsets: number[], delta: number) {
  let b = sortedMedian([...offsets].sort(ascending)),
    low = b - delta,
    high = b + delta;
  for (let pass = 0; pass < 64; pass++) {
    let score = 0,
      active = 0;
    for (const offset of offsets) {
      const residual = offset - b;
      score += clipped(residual, delta);
      if (Math.abs(residual) < delta) active++;
    }
    if (Math.abs(score) <= 8 * Number.EPSILON * offsets.length * delta) break;
    if (score > 0) low = b;
    else high = b;
    const newton = active ? b + score / active : NaN;
    const next = newton > low && newton < high ? newton : (low + high) / 2;
    if (next === b) break;
    b = next;
  }
  return b;
}

export function huberLine(xs: number[], ys: number[]) {
  const secants = xs
    .slice(1)
    .map((x, i) => (ys[i + 1]! - ys[i]!) / (x - xs[i]!))
    .sort(ascending);
  let slope = sortedMedian(secants);
  const pilot = ys.map((y, i) => y - slope * xs[i]!);
  const center = sortedMedian(pilot.sort(ascending));
  // Estimate noise from pilot residual MAD. The floor is relative to half the observed value range.
  const delta = Math.max(1e-8, 1.345 * 1.4826 * sortedMedian(pilot.map(y => Math.abs(y - center)).sort(ascending)));
  const ols = leastSquares(xs, ys);
  if (ys.every((y, i) => Math.abs(y - ols.intercept - ols.slope * xs[i]!) <= delta)) return { ...ols, delta };
  // Positive Huber weights put an optimum slope inside the range of observed secant slopes.
  let low = secants[0]!,
    high = secants[secants.length - 1]!;
  let line = { slope, intercept: center };
  for (let pass = 0; pass < 96; pass++) {
    const offsets = ys.map((y, i) => y - slope * xs[i]!);
    const intercept = huberLocation(offsets, delta);
    line = { slope, intercept };
    const score = offsets.reduce((s, y, i) => s + (xs[i]! - 0.5) * clipped(y - intercept, delta), 0);
    if (Math.abs(score) <= 8 * Number.EPSILON * xs.length * delta || high - low <= 1e-13) break;
    if (score > 0) low = slope;
    else high = slope;
    const next = (low + high) / 2;
    if (next === slope) break;
    slope = next;
  }
  return { ...line, delta };
}
