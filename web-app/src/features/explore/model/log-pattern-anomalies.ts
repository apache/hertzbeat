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

import type { ExactTimeWindow } from '@/shared/query-context';
import { logSeverityCategory } from '@/shared/log-severity';
import { groupLogPatterns, type LogPattern } from './explore-log-patterns';
import type { LogRow } from './explore-signal-contract';

export const MIN_COMPARISON_LOGS = 12;
const patternScope = {
  source: 'body',
  groupBy: [
    'service',
    'builtin:severityCategory',
    'resource:service.namespace',
    'resource:deployment.environment.name',
    'resource:deployment.environment',
    'resource:source',
    'attribute:source'
  ]
};

type PatternAnomaly = { group: LogPattern; before: number; rows: LogRow[]; score: number };

export function patternAnomalies(rows: LogRow[], window: ExactTimeWindow) {
  const start = BigInt(window.from) * 1_000_000n;
  const end = BigInt(window.to) * 1_000_000n;
  const midpoint = (start + end) / 2n;
  const earlier = { logs: 0, lowerSeverity: 0 };
  const later = { logs: 0, lowerSeverity: 0 };
  const messages: LogRow[] = [];
  const recent = new Set<LogRow>();
  for (const row of rows) {
    const severity = logSeverityCategory(row.severityNumber);
    const time = textLogTime(row, start, end);
    if (!severity || time === undefined) continue;
    const half = time < midpoint ? earlier : later;
    half.logs++;
    if (['WARN', 'ERROR', 'FATAL'].includes(severity)) {
      messages.push(row);
      if (half === later) recent.add(row);
    } else half.lowerSeverity++;
  }

  const comparable = Math.min(earlier.logs, later.logs) >= MIN_COMPARISON_LOGS;
  // In an error-only search the growth itself is the signal. Normalize by traffic only
  // when both periods contain enough lower-severity logs to support that comparison.
  const compareTraffic = Math.min(earlier.lowerSeverity, later.lowerSeverity) >= MIN_COMPARISON_LOGS;
  const expected = compareTraffic ? Math.max(0.5, later.logs / (earlier.logs + later.logs)) : 0.5;
  const findings = comparable ? findIncreases(messages, recent, expected) : [];
  return { earlier: earlier.logs, later: later.logs, comparable, findings };
}

function textLogTime(row: LogRow, start: bigint, end: bigint) {
  const raw = row.timeUnixNano ?? row.observedTimeUnixNano;
  if (!raw || typeof row.body !== 'string' || !row.body.trim()) return undefined;
  const ns = BigInt(raw);
  return ns >= start && ns <= end ? ns : undefined;
}

function findIncreases(messages: LogRow[], recent: Set<LogRow>, expected: number) {
  const findings: PatternAnomaly[] = [];
  const { groups } = groupLogPatterns(messages, messages.length, patternScope);
  const threshold = Math.log(Math.max(1, groups.length) / 0.05);
  for (const group of groups) {
    const members = group.rows.filter(row => recent.has(row));
    const before = group.rows.length - members.length;
    const score = increaseScore(before, members.length, expected);
    if (score >= threshold) findings.push({ group, before, rows: members, score });
  }
  return findings.sort((a, b) => b.score - a.score || a.group.key.localeCompare(b.group.key));
}

// Conditional on the number of occurrences, an unchanged pattern has equal exposure in both
// halves. Using the larger of elapsed-time and log-volume shares also rules out traffic-only growth.
// The one-sided binomial Chernoff bound is conservative for sampling without replacement.
function increaseScore(before: number, after: number, expected: number) {
  const total = before + after;
  if (after < 3 || after <= total * expected) return 0;
  return (
    after * Math.log(after / (total * expected)) + (before ? before * Math.log(before / (total * (1 - expected))) : 0)
  );
}
