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
import { parseNativeHistogram, bucketLabel } from './native-histogram';

it('keeps native buckets and all four boundary conventions', () => {
  const sample = {
    count: '20',
    sum: '40',
    buckets: [
      [0, '1', '2', '8'],
      [0, '2', '4', '10'],
      [0, '4', '8', '2']
    ]
  };
  expect(parseNativeHistogram(sample)?.buckets.map(b => [bucketLabel(b), b.count])).toEqual([
    ['(1, 2]', 8],
    ['(2, 4]', 10],
    ['(4, 8]', 2]
  ]);
  expect([0, 1, 2, 3].map(rule => bucketLabel({ rule, lower: '-1', upper: '0' }))).toEqual([
    '(-1, 0]',
    '[-1, 0)',
    '(-1, 0)',
    '[-1, 0]'
  ]);
  expect(parseNativeHistogram({ count: '0', sum: '0' })?.count).toBe(0);
  expect(parseNativeHistogram({ ...sample, buckets: [[0, '2', '1', '8']] })).toBeUndefined();
  expect(parseNativeHistogram({ ...sample, buckets: [[4, '1', '2', '8']] })).toBeUndefined();
});
