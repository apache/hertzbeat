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

import { z } from 'zod';
import type { ExactTimeWindow } from '@/shared/query-context';

const count = z.number().int().nonnegative().safe();
const part = z.object({
  service: z.string().min(1),
  namespace: z.string().nullable(),
  environment: z.string().nullable(),
  resource: z.string().nullable(),
  totalMs: z.number().nonnegative().finite()
});
const bucket = z.object({ start: count, measured: count.positive(), parts: z.array(part).min(1) });
export const requestTimeSchema = z
  .object({
    requests: count,
    sampled: count.max(100),
    measured: count,
    limitSkipped: count,
    bucketWidthMs: count.positive(),
    buckets: z.array(bucket).max(24)
  })
  .refine(
    value =>
      value.sampled <= value.requests &&
      value.measured + value.limitSkipped <= value.sampled &&
      value.buckets.reduce((sum, item) => sum + item.measured, 0) === value.measured
  );

export type RequestTime = z.infer<typeof requestTimeSchema>;
export type RequestTimeMode = 'average' | 'total' | 'share';
export type RequestTimeGroup = 'service' | 'resource';

type Contributor = { key: string; name: string; context: string; total: number };
type Interval = { measured: number; total: number; times: Map<string, number> };

function contribution(ms: number, measured: number, elapsed: number, mode: RequestTimeMode) {
  if (mode === 'total') return ms;
  if (mode === 'average') return measured > 0 ? ms / measured : null;
  return elapsed > 0 ? (100 * ms) / elapsed : null;
}

function aggregate(data: RequestTime, group: RequestTimeGroup, unnamed: string) {
  const contributors = new Map<string, Contributor>();
  const intervals = new Map<number, Interval>();
  let total = 0;
  for (const bucket of data.buckets) {
    const interval: Interval = { measured: bucket.measured, total: 0, times: new Map() };
    for (const part of bucket.parts) {
      const identity = [part.service, part.namespace, part.environment];
      const key = JSON.stringify(group === 'resource' ? [...identity, part.resource] : identity);
      const row = contributors.get(key) ?? {
        key,
        name: group === 'resource' ? (part.resource ?? unnamed) : part.service,
        context: (group === 'resource' ? identity : identity.slice(1)).filter(Boolean).join(' · '),
        total: 0
      };
      row.total += part.totalMs;
      contributors.set(key, row);
      interval.times.set(key, (interval.times.get(key) ?? 0) + part.totalMs);
      interval.total += part.totalMs;
    }
    intervals.set(bucket.start, interval);
    total += interval.total;
  }
  return { contributors, intervals, total };
}

export function requestTimeView(
  data: RequestTime,
  window: ExactTimeWindow,
  mode: RequestTimeMode,
  group: RequestTimeGroup,
  labels: { unnamed: string; other: string }
) {
  const { contributors, intervals, total } = aggregate(data, group, labels.unnamed);
  const rows = [...contributors.values()]
    .sort((a, b) => b.total - a.total || a.key.localeCompare(b.key))
    .map(row => ({ ...row, value: contribution(row.total, data.measured, total, mode) }));
  const displayed = rows.slice(0, 6);
  const chartGroups = displayed.map(row => ({
    key: row.key,
    name: displayed.some(other => other.key !== row.key && other.name === row.name)
      ? [row.name, row.context].filter(Boolean).join(' · ')
      : row.name
  }));
  if (rows.length > displayed.length) chartGroups.push({ key: 'other', name: labels.other });
  const length = Math.min(24, Math.floor((window.to - window.from) / data.bucketWidthMs) + 1);
  const timestamps = Array.from({ length }, (_, index) => window.from + index * data.bucketWidthMs);
  const series = chartGroups.map(({ key, name }) => ({
    key,
    name,
    displayName: name,
    labels: {},
    unit: mode === 'share' ? '%' : 'ms',
    points: timestamps.map(timestamp => {
      const interval = intervals.get(timestamp);
      if (!interval) return { timestamp, value: null };
      const ms =
        key === 'other'
          ? Math.max(0, interval.total - displayed.reduce((sum, row) => sum + (interval.times.get(row.key) ?? 0), 0))
          : (interval.times.get(key) ?? 0);
      return { timestamp, value: contribution(ms, interval.measured, interval.total, mode) };
    })
  }));
  return { rows, series, total: contribution(total, data.measured, total, mode) };
}
