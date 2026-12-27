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
import { expect, it } from 'vitest';
import type { MetricAnomalies } from '@/shared/query-context/metric-anomaly-function';
import { anomalyEstimates } from './metric-anomaly-model';
import { anomalyHistoryWindows } from './metric-anomaly-history';

const hour = 3_600_000;
const step = hour / 4;
const start = Date.UTC(2025, 9, 1);
const basic: MetricAnomalies = { algorithm: 'basic', bounds: 2 };
const robust: MetricAnomalies = { algorithm: 'robust', bounds: 2, seasonality: 'hourly' };
const agile: MetricAnomalies = { ...robust, algorithm: 'agile' };

it('reads both endpoints of a full day of physical observations for each earlier week', () => {
  const day = 24 * hour;
  const week = 7 * day;
  const settings: MetricAnomalies = { algorithm: 'robust', bounds: 2, seasonality: 'weekly' };
  const reads = anomalyHistoryWindows({ from: start, to: start + day }, settings, start);
  expect(reads).toEqual([6, 5, 4, 3, 2, 1].map(lag => ({ from: start - lag * week, to: start - lag * week + day })));
});

function bands(ys: number[], options: MetricAnomalies, interval = step) {
  const samples = new Map(ys.map((v, i) => [start + i * interval, v]));
  return [...anomalyEstimates(samples, new Set(samples.keys()), options, interval).values()];
}

it('uses lagging interpolated quartiles for signed values, fractional widths and finite extremes', () => {
  const result = bands([-4, 0, 4, 700], { ...basic, bounds: 0.25 });
  expect(result).toEqual([{ lower: -1 / 1.349, upper: 1 / 1.349 }]);
  expect(bands([Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE, -10], basic)).toEqual([
    { lower: Number.MAX_VALUE, upper: Number.MAX_VALUE }
  ]);
  expect(bands([-Number.MAX_VALUE, 0, Number.MAX_VALUE, 1], basic)).toEqual([null]);
  const subnormal = Number.MIN_VALUE;
  expect(bands([subnormal, subnormal, subnormal, 0], basic)).toEqual([{ lower: subnormal, upper: subnormal }]);
});

it('learns three earlier matching UTC phases, preserves translation and adjusts agile to a sustained shift', () => {
  const phase = [4, 8, 12, 16];
  const stable = Array.from({ length: 6 }, () => phase).flat();
  const shifted = [...stable, 24, 28, 32, 36];
  const durable = bands(shifted, robust);
  expect(durable).toHaveLength(shifted.length - 12);
  expect(durable.at(-1)).toEqual({ lower: 16, upper: 16 });
  expect(
    bands(
      shifted.map(x => x + 1000),
      robust
    ).at(-1)
  ).toEqual({ lower: 1016, upper: 1016 });
  expect(bands(shifted, agile).at(-1)).toEqual({ lower: 35.68, upper: 36.32 });
  expect(
    bands(
      shifted.map(x => x + 1000),
      agile
    ).at(-1)
  ).toEqual({ lower: 1015.68, upper: 1056.32 });
});

it('excludes future values, unmatched phases and missing current measurements', () => {
  const samples = new Map([
    [0, 2],
    [hour, 4],
    [2 * hour, 6],
    [3 * hour, 999],
    [4 * hour, 1000],
    [23, 7]
  ]);
  const visible = new Set([2 * hour, 3 * hour, 3 * hour + 23]);
  const result = anomalyEstimates(samples, visible, robust);
  expect([...result]).toEqual([[3 * hour, { lower: 8, upper: 8 }]]);
});

it('bounds and aligns scarce seasonal history for shifted or offset buckets', () => {
  const day = 24 * hour,
    anchor = start + 3 * hour;
  const win = { from: anchor + 5101, to: anchor + day + 5099 };
  const reads = anomalyHistoryWindows(
    win,
    { algorithm: 'robust', bounds: 1, seasonality: 'weekly' },
    anchor,
    day,
    42 * day
  )!;
  expect(reads).toHaveLength(6);
  expect(reads.at(-1)).toEqual({ from: anchor - 7 * day, to: anchor - 5 * day - 1 });
  expect(reads[0]?.from).toBe(anchor - 42 * day);
  expect(reads.every(r => r.to < win.from)).toBe(true);
  expect(anomalyHistoryWindows(win, robust, anchor, day, 42 * day)).toBeUndefined();
});

it('splits ordinary reads on whole output buckets and limits repeated work', () => {
  const win = { from: start, to: start + 24 * hour - 1 };
  const reads = anomalyHistoryWindows(win, robust, start, 30_000)!;
  expect(reads.every(r => r.to < win.from && r.to - r.from < 24 * hour && (r.to + 1 - r.from) % 30_000 === 0)).toBe(
    true
  );
  expect(reads[0]?.from).toBe(start - 6 * hour);
  expect(reads.at(-1)?.to).toBe(start - 1);
});
