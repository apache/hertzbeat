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

import { describe, expect, it } from 'vitest';
import {
  largestSeriesIncrease,
  parseMetricCardinality,
  tagChanges,
  type CardinalityBucket
} from './metric-cardinality';

const buckets = [2, 123, 0, 3].map((n, i): CardinalityBucket => ({
  start: 100 + i,
  end: 100 + i,
  series: n,
  samples: 2 * n,
  tagValues: n ? { pod: n, rack: 2 } : {}
}));
const payload = { metric: 'workers', start: 100, end: 103, state: 'ready', buckets };
const window = { from: 100, to: 103 };
describe('metric cardinality', () => {
  it('ranks observed tag growth and keeps an empty interval', () => {
    const result = parseMetricCardinality(payload, 'workers', window);
    expect(largestSeriesIncrease(result.buckets)).toBe(1);
    expect(tagChanges(buckets[0]!, buckets[1]!)).toEqual([
      { tag: 'pod', previous: 2, current: 123, change: 121 },
      { tag: 'rack', previous: 2, current: 2, change: 0 }
    ]);
    expect(buckets[2]!.samples).toBe(0);
  });
  it('rejects a single timestamp that cannot be compared to a preceding interval', () => {
    const invalid = { ...payload, end: 100, buckets: buckets.slice(0, 1) };
    expect(() => parseMetricCardinality(invalid, 'workers', { from: 100, to: 100 })).toThrow();
  });
  it('requires the exact metric, interval edges and feasible counts', () => {
    for (const change of [
      { metric: 'near' },
      { state: 'unavailable' },
      { buckets: buckets.slice(1) },
      { buckets: [{ ...buckets[0], end: 101 }, ...buckets.slice(1)] },
      { buckets: [{ ...buckets[0], samples: 1 }, ...buckets.slice(1)] }
    ])
      expect(() => parseMetricCardinality({ ...payload, ...change }, 'workers', window)).toThrow();
  });
});
