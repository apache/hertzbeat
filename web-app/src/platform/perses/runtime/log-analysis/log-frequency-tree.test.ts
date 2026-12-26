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

import { expect, it } from 'vitest';
import { logAnalysisResultSchema, type LogAnalysisResult } from '../../logs/log-analysis';
import { frequencyTree } from './log-frequency-tree';
import type { TFunction } from 'i18next';

const t = ((key: string) => key) as TFunction;
function group(values: string[], count: number) {
  const fields = ['attribute:service', 'attribute:version'];
  return {
    keys: values.map((value, index) => ({ field: fields[index]!, kind: 'value' as const, value })),
    count,
    kind: null,
    value: null,
    buckets: []
  };
}
const data: LogAnalysisResult = {
  window: { start: 1, end: 10 },
  matchingTotal: 12,
  view: 'hierarchy',
  grouping: {
    version: 1,
    dimensions: [
      { field: 'attribute:service', limit: 2 },
      { field: 'attribute:version', limit: 1 }
    ]
  },
  field: null,
  limit: 2,
  order: 'count-desc',
  minCount: 1,
  intervalMs: null,
  truncated: true,
  groups: [group(['a'], 8), group(['b'], 3), group(['a', 'v1'], 5), group(['b', 'v1'], 2)]
};
it('retains independent prefix subtotals and uses the whole population for both area charts', () => {
  const tree = frequencyTree(logAnalysisResultSchema.parse(data), t);
  expect(tree.roots.map(node => node.count)).toEqual([8, 3, 1]);
  expect(tree.roots[0]?.children.map(node => node.count)).toEqual([5, 3]);
  expect(tree.leaves.map(node => node.count)).toEqual([5, 2, 5]);
  expect(tree.leaves[0]?.id).not.toBe(tree.leaves[1]?.id);
  expect(tree.leaves.at(-1)?.group).toBeUndefined();
});
it.each([
  [group(['a', 'v1'], 3)],
  [group([''], 1)],
  [group(['a'], 2), group(['a', 'v1'], 3)],
  [group(['a'], 2), group(['a', 'v1'], 1), group(['a', 'v2'], 1)],
  [group(['a'], 13)]
])('rejects invalid prefix evidence', (...groups) => {
  expect(logAnalysisResultSchema.safeParse({ ...data, groups }).success).toBe(false);
});
it('accounts for the entire hidden population when no scalar prefix qualifies', () => {
  expect(frequencyTree({ ...data, groups: [] }, t).roots).toMatchObject([{ count: 12, children: [] }]);
  expect(frequencyTree({ ...data, groups: [], matchingTotal: 0 }, t).roots).toEqual([]);
});
