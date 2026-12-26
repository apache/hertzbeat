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

import type { LogGroupKey, LogGrouping } from './log-grouping';

type Prefix = { keys?: LogGroupKey[] | undefined; count: number };

export function prefixId(keys: readonly LogGroupKey[]) {
  return JSON.stringify(keys.map(key => [key.field, key.kind, key.value]));
}

export function validHierarchy(groups: Prefix[], grouping: LogGrouping | undefined, matchingTotal: number) {
  if (!grouping) return false;
  const counts = new Map([[prefixId([]), matchingTotal]]);
  const children = new Map<string, { count: number; groups: number }>();
  for (const group of groups) {
    const keys = group.keys;
    if (
      !keys?.length ||
      keys.some((key, i) => key.field !== grouping.dimensions[i]?.field || key.kind !== 'value' || !key.value)
    )
      return false;
    const id = prefixId(keys);
    if (counts.has(id)) return false;
    counts.set(id, group.count);
    const parent = prefixId(keys.slice(0, -1));
    const covered = children.get(parent) ?? { count: 0, groups: 0 };
    covered.count += group.count;
    if (++covered.groups > grouping.dimensions[keys.length - 1]!.limit) return false;
    children.set(parent, covered);
  }
  return [...children].every(([parent, covered]) => covered.count <= (counts.get(parent) ?? 0));
}
