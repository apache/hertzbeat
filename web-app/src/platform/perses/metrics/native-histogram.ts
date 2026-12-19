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
import { z } from 'zod';

const numberText = z.string().regex(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u);
const count = numberText
  .refine(text => Number.isFinite(Number(text)) && Number(text) >= 0)
  .transform((text): { count: number; reportedCount?: string } => {
    const value = Number(text);
    return String(value) === text ? { count: value } : { count: value, reportedCount: text };
  });
const bound = z.union([numberText, z.enum(['-Inf', '+Inf'])]);
const boundary = (value: string) => (value === '-Inf' ? -Infinity : value === '+Inf' ? Infinity : Number(value));
const bucket = z
  .tuple([z.number().int().min(0).max(3), bound, bound, count])
  .refine(([, lower, upper]) => boundary(lower) <= boundary(upper))
  .transform(([rule, lower, upper, observations]) => ({ rule, lower, upper, ...observations }));
const histogram = z
  .object({
    count,
    sum: z.union([numberText, z.enum(['NaN', '-Inf', '+Inf'])]),
    buckets: z.array(bucket).optional().default([])
  })
  .transform(({ count: observations, sum, buckets }) => ({ ...observations, sum, buckets }));
type NativeHistogram = z.infer<typeof histogram>;
export type HistogramSamples = { histogram: NativeHistogram; timestamp: number }[];

export function parseNativeHistogram(value: unknown) {
  const parsed = histogram.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function bucketLabel({ rule, lower, upper }: { rule: number; lower: string; upper: string }) {
  return `${rule === 1 || rule === 3 ? '[' : '('}${lower}, ${upper}${rule === 0 || rule === 3 ? ']' : ')'}`;
}

export function nativeHistogramJson(sample: NativeHistogram) {
  return JSON.stringify({
    count: sample.reportedCount ?? String(sample.count),
    sum: sample.sum,
    buckets: sample.buckets.map(bucket => [
      bucket.rule,
      bucket.lower,
      bucket.upper,
      bucket.reportedCount ?? String(bucket.count)
    ])
  });
}

export function hasHistogramSeries(series: { histograms?: HistogramSamples | undefined }[]) {
  return series.length > 0 && series.every(item => item.histograms !== undefined);
}
export function histogramSamples(
  rows: unknown[][],
  timeIndex: number,
  valueIndex: number
): HistogramSamples | undefined {
  const values: HistogramSamples = [];
  for (const row of rows) {
    const timestamp = row[timeIndex];
    const sample = parseNativeHistogram(row[valueIndex]);
    if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp <= 0 || !sample)
      return undefined;
    values.push({ timestamp, histogram: sample });
  }
  return values;
}

export function shiftHistogramSamples(samples: HistogramSamples | undefined, offsetMs: number) {
  if (!samples || !offsetMs) return samples;
  return samples.map(sample => ({ ...sample, timestamp: sample.timestamp + offsetMs }));
}
