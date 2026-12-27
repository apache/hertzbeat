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

import type { LogRow } from './explore-signal-contract';
import { defaultPatternSettings, patternDimension, patternField, type PatternDimension } from './log-pattern-fields';
import { logMessageShape, logMessageTokens, messageParts, variableWords } from './log-pattern-message';

export type LogPattern = {
  key: string;
  template: string;
  parts: string[];
  dimensions: PatternDimension[];
  rows: LogRow[];
  values: string[][];
};

type Candidate = {
  row: LogRow;
  tokens: ReturnType<typeof logMessageTokens>;
  dimensions: PatternDimension[];
  shape: string;
};

export function groupLogPatterns(rows: LogRow[], total: number, settings = defaultPatternSettings) {
  const families = new Map<string, Candidate[]>();
  const candidates: Candidate[] = [];
  let excluded = 0;
  for (const row of rows) {
    const raw = patternField(row, settings.source);
    if (typeof raw !== 'string' || !raw.trim()) {
      excluded++;
      continue;
    }
    const tokens = logMessageTokens(raw.trim());
    const dimensions = settings.groupBy.map(field => patternDimension(row, field));
    const shape = JSON.stringify([dimensions, logMessageShape(tokens)]);
    const candidate = { row, tokens, dimensions, shape };
    const family = families.get(shape);
    if (family) family.push(candidate);
    else families.set(shape, [candidate]);
    candidates.push(candidate);
  }
  const slots = new Map([...families].map(([shape, family]) => [shape, variableWords(family)]));
  const groups = collectPatterns(candidates, slots);
  groups.sort((left, right) => right.rows.length - left.rows.length || left.key.localeCompare(right.key));
  return { total, sampled: rows.length, excluded, groups };
}

function collectPatterns(candidates: Candidate[], slots: Map<string, Set<number>>) {
  const groups = new Map<string, LogPattern>();
  for (const { row, tokens, dimensions, shape } of candidates) {
    const { parts, values } = messageParts(tokens, slots.get(shape)!);
    const key = JSON.stringify([dimensions, parts]);
    let group = groups.get(key);
    if (!group) {
      group = { key, dimensions, parts, template: parts.join('?'), rows: [], values: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
    group.values.push(values);
  }
  return [...groups.values()];
}

export function patternValueCounts(group: LogPattern, slot: number) {
  const counts = new Map<string, number>();
  for (const values of group.values) {
    const value = values[slot];
    if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort(([a, left], [b, right]) => right - left || a.localeCompare(b));
}

export function patternRowsForValue(group: LogPattern, slot: number, value?: string) {
  return value === undefined ? group.rows : group.rows.filter((_, i) => group.values[i]?.[slot] === value);
}

export function findLogPatterns(groups: LogPattern[], filter: string, rarest: boolean) {
  const search = filter.toLowerCase();
  const matches = groups.filter(group =>
    [group.template, ...group.dimensions].some(value =>
      String(value ?? '')
        .toLowerCase()
        .includes(search)
    )
  );
  return rarest ? matches.reverse() : matches;
}
