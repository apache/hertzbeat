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

import type { useDashboardPanelQuery } from './use-dashboard-panel-query';
type Result = NonNullable<ReturnType<typeof useDashboardPanelQuery>['result']['data']>['additional'][number];

// Native tables select by row identity. Overlapping queries must resolve to the same displayed evidence.
export function combinedTableResults(results: Result[], kind: string): Result[] {
  if (results.length < 2 || results.some(result => result.outcome.state === 'error')) return results;
  if (kind === 'LogsTable') return mergeLogs(results);
  if (kind !== 'TraceTable') return results;
  const ready = results
    .filter(result => result.kind === 'trace-table')
    .filter(result => result.outcome.state === 'ready');
  const first = ready[0];
  if (!first) return results;
  const rows = ready.flatMap(result => (result.outcome.state === 'ready' ? result.outcome.data.rows : []));
  const unique = Array.from(new Map(rows.map(row => [row.traceId, row])).values());
  return [
    {
      ...first,
      outcome: { state: 'ready', truncated: combinedCoverage(results), data: { rows: unique, total: unique.length } }
    }
  ];
}

function mergeLogs(results: Result[]): Result[] {
  const sources = results.filter(result => result.kind === 'logs');
  const first = sources.find(result => result.outcome.state === 'ready');
  if (!first) return results;
  const seen = new Set<string>();
  const rows = sources
    .flatMap(result => (result.outcome.state === 'ready' ? result.outcome.data.rows : []))
    .filter(row => {
      if (!row.logRecordUid) return true;
      if (seen.has(row.logRecordUid)) return false;
      seen.add(row.logRecordUid);
      return true;
    });
  const sort = sources.every(result => result.query.sort === 'oldest') ? 'oldest' : 'newest';
  return [
    {
      ...first,
      query: { ...first.query, sort },
      outcome: { state: 'ready', truncated: combinedCoverage(results), data: { rows, total: rows.length } }
    }
  ];
}

export function combinedCoverage(results: Result[]) {
  if (results.some(row => row.outcome.state !== 'error' && row.outcome.truncated === true)) return true;
  return results.some(row => row.outcome.state !== 'error' && row.outcome.truncated === 'unknown')
    ? ('unknown' as const)
    : false;
}
