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

import { logSeverityCategory } from '@/shared/log-severity';
import type { LogRow } from './explore-signal-contract';
import { logInspectorAnalysisTarget } from './explore-log-inspector-analysis';
import { patternField } from './log-pattern-fields';
import { MIN_COMPARISON_LOGS } from './log-pattern-anomalies';

type TagValue = string | number | boolean;
type Cohort = { field: string; value: TagValue; logs: number; classified: number; errors: number };
export type ErrorOutlier = Cohort & { score: number };
const MAX_COHORTS = 65_536;

function errorIndicator(row: LogRow) {
  const level = logSeverityCategory(row.severityNumber);
  return level ? Number(level === 'ERROR' || level === 'FATAL') : undefined;
}

export function outlierRows(rows: LogRow[], finding: ErrorOutlier) {
  return rows.filter(row => errorIndicator(row) === 1 && patternField(row, finding.field) === finding.value);
}

function tagValue(value: unknown): value is TagValue {
  if (typeof value === 'string') return value.length <= 256 && value.trim().length > 0;
  return typeof value === 'number' || typeof value === 'boolean';
}

function* scalarTags(row: LogRow): Generator<['resource' | 'attribute', string, TagValue]> {
  for (const [source, tags] of [
    ['resource', row.resource],
    ['attribute', row.attributes]
  ] as const) {
    for (const [key, value] of Object.entries(tags ?? {})) {
      if (tagValue(value)) yield [source, key, value];
    }
  }
}

// Compare each scalar tag to all other classified rows, including rows without that tag.
// Distinct containers and typed values keep identically spelled fields and values separate.
function collectCohorts(rows: LogRow[]) {
  const fields = new Map<string, Map<TagValue, Cohort> | null>();
  const cohorts: Cohort[] = [];
  for (const row of rows) {
    const failed = errorIndicator(row);
    for (const [source, key, value] of scalarTags(row)) {
      const field = source + ':' + key;
      if (!fields.has(field)) fields.set(field, logInspectorAnalysisTarget(source, key, value) ? new Map() : null);
      const values = fields.get(field);
      if (!values) continue;
      let group = values.get(value);
      if (!group) {
        if (cohorts.length === MAX_COHORTS) return undefined;
        group = { field, value, logs: 0, classified: 0, errors: 0 };
        values.set(value, group);
        cohorts.push(group);
      }
      group.logs++;
      group.classified += Number(failed !== undefined);
      group.errors += failed ?? 0;
    }
  }
  return cohorts;
}

export function errorOutliers(rows: LogRow[]) {
  let classified = 0,
    errors = 0;
  for (const row of rows) {
    const failed = errorIndicator(row);
    classified += Number(failed !== undefined);
    errors += failed ?? 0;
  }
  const cohorts = collectCohorts(rows);
  const eligible =
    cohorts?.filter(g => g.classified >= MIN_COMPARISON_LOGS && classified - g.classified >= MIN_COMPARISON_LOGS) ?? [];
  const findings: ErrorOutlier[] = [];
  const threshold = Math.log(Math.max(1, eligible.length) / 0.05);
  for (const group of eligible) {
    const other = classified - group.classified;
    const excess = group.errors * other - (errors - group.errors) * group.classified;
    const populationProduct = group.classified * other;
    // A one-sided two-sample Hoeffding test and multiplicity correction on the Explorer population.
    if (group.errors < 3 || 20 * excess < populationProduct || group.errors * rows.length <= errors * group.logs)
      continue;
    const delta = excess / populationProduct;
    const score = 2 * (populationProduct / classified) * delta * delta;
    if (score >= threshold) findings.push({ ...group, score });
  }
  findings.sort(
    (a, b) => b.score - a.score || a.field.localeCompare(b.field) || String(a.value).localeCompare(String(b.value))
  );
  return { classified, errors, comparable: eligible.length, capacityExceeded: !cohorts, findings };
}
