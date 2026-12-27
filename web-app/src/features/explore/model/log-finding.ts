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

import type { ExactTimeWindow } from '@/shared/query-context';
import isEqual from 'lodash/isEqual';
import { isLogRecordUid } from './explore-field-contract';
import { buildLogInvestigationPath, validTraceId, validSpanId } from './explore-investigation-model';
import type { LogExploreQuery } from './explore-query';
import { parseSavedExploreQuery } from './explore-saved-query-schema';
import { buildExploreSharePath } from './explore-share-link';
import type { LogRow } from './explore-signal-contract';
import { buildExplorePath, parseExploreQuery } from './explore-url-model';

export type FindingQuery = LogExploreQuery & {
  start: number;
  end: number;
  timeZone: string;
  source: 'external' | 'self';
};
export type LogFindingCell = {
  kind: 'log';
  title: string;
  query: FindingQuery;
  record?: LogRow | undefined;
  excerpt?: string | undefined;
  note?: string | undefined;
};

export type FindingSnapshot = { title: string; snapshot: string };
export type CapturedFinding = LogFindingCell | FindingSnapshot;
export type PersonalLogFinding = { key: string; revision: number; cell: LogFindingCell };
export type ListedLogFinding =
  | PersonalLogFinding
  | (Pick<PersonalLogFinding, 'key' | 'revision'> & {
      cell: null;
      title: string;
    });

export function readFindingQuery(raw: unknown): FindingQuery | undefined {
  const query = parseSavedExploreQuery(raw);
  if (query?.signal !== 'logs' || query.live || query.logRecordUid || !query.start || !query.end || !query.timeZone)
    return undefined;
  const fields = Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined));
  return {
    ...fields,
    signal: 'logs',
    timeRange: query.timeRange,
    start: query.start,
    end: query.end,
    source: query.source === 'self' ? 'self' : 'external',
    timeZone: query.timeZone
  };
}

export function captureLogFinding(
  query: LogExploreQuery,
  window: ExactTimeWindow | undefined,
  zone: string,
  title: string,
  record?: LogRow,
  excerpt?: string
): LogFindingCell | undefined {
  if ((query.live && !record) || (record && !isLogRecordUid(record.logRecordUid))) return undefined;
  const path = buildExploreSharePath({ ...query, live: undefined }, 'exact', window, query.timeZone ?? zone);
  if (!path || !title.trim()) return undefined;
  const parsed = parseExploreQuery(new URLSearchParams(path.split('?')[1]));
  const fixed = readFindingQuery(Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined)));
  return (
    fixed && {
      kind: 'log',
      title: title
        .trim()
        .slice(0, 120)
        .replace(/[\uD800-\uDBFF]$/u, ''),
      query: fixed,
      ...(record && { record }),
      ...(record && excerpt && { excerpt })
    }
  );
}

export function matchesFindingRecord(row: LogRow, source: string | undefined) {
  return source !== undefined && isEqual(row, JSON.parse(source));
}

export function recordFindingSnapshot(cell: LogFindingCell, recordSource: string): FindingSnapshot {
  // Serialize authored fields normally and embed the selected record without decoding its numbers.
  const metadata = JSON.stringify({ ...cell, record: undefined });
  return { title: cell.title, snapshot: metadata.slice(0, -1) + ',"record":' + recordSource + '}' };
}

export function logFindingPath(cell: LogFindingCell) {
  const { query, record } = cell;
  if (!record || !isLogRecordUid(record.logRecordUid)) return buildExplorePath(query);
  return buildLogInvestigationPath(
    query,
    {
      logRecordUid: record.logRecordUid,
      timeUnixNano: record.timeUnixNano,
      traceId: record.traceId && validTraceId(record.traceId) ? record.traceId : undefined,
      spanId:
        record.traceId && validTraceId(record.traceId) && record.spanId && validSpanId(record.spanId)
          ? record.spanId
          : undefined
    },
    { from: query.start, to: query.end },
    query.timeZone
  );
}
