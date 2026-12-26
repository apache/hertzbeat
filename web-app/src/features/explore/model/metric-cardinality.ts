/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { ExploreSignalContractError } from './explore-signal-contract';

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.number().int().positive().max(8_640_000_000_000_000);
const bucket = z.object({
  start: timestamp,
  end: timestamp,
  series: count,
  samples: count,
  tagValues: z.record(z.string(), count)
});
const response = z.object({
  metric: z.string(),
  start: timestamp,
  end: timestamp,
  state: z.enum(['ready', 'scope_too_large', 'unavailable']),
  buckets: z.array(bucket).max(4)
});
export type CardinalityBucket = z.infer<typeof bucket>;

export function parseMetricCardinality(raw: unknown, metric: string, window: ExactTimeWindow) {
  const result = response.safeParse(raw);
  if (!result.success) throw new ExploreSignalContractError();
  const { data } = result;
  if (
    data.metric !== metric ||
    data.start !== window.from ||
    data.end !== window.to ||
    data.end <= data.start ||
    data.end - data.start > 86_400_000
  )
    throw new ExploreSignalContractError();
  const length = data.end - data.start + 1;
  const slots = data.state === 'ready' ? Math.min(4, length) : 0;
  if (
    data.buckets.length !== slots ||
    !data.buckets.every(
      (row, i) =>
        row.start === data.start + Math.ceil((i * length) / slots) &&
        row.end === data.start + Math.ceil(((i + 1) * length) / slots) - 1 &&
        row.samples >= row.series &&
        (row.samples === 0) === (row.series === 0) &&
        Object.values(row.tagValues).every(n => n > 0 && n <= row.series)
    )
  )
    throw new ExploreSignalContractError();
  return data;
}

export function largestSeriesIncrease(buckets: CardinalityBucket[]) {
  let selected = 1;
  for (let i = 2; i < buckets.length; i++) {
    if (buckets[i]!.series - buckets[i - 1]!.series > buckets[selected]!.series - buckets[selected - 1]!.series)
      selected = i;
  }
  return selected;
}

export function tagChanges(before: CardinalityBucket, after: CardinalityBucket) {
  return Array.from(new Set([...Object.keys(before.tagValues), ...Object.keys(after.tagValues)]), tag => {
    const previous = Object.hasOwn(before.tagValues, tag) ? before.tagValues[tag]! : 0;
    const current = Object.hasOwn(after.tagValues, tag) ? after.tagValues[tag]! : 0;
    return { tag, previous, current, change: current - previous };
  }).sort((a, b) => b.change - a.change || b.current - a.current || a.tag.localeCompare(b.tag));
}
