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

import type { TFunction } from 'i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { readLogExportPage } from '../api/explore-log-export-api';
import { logPageCsv, type LogColumn } from '../model/explore-log-columns';
import { LogExportError, type LogExportFormat, type LogExportScope } from '../model/explore-log-export';
import type { LogExploreQuery } from '../model/explore-query';
import type { LogHistoryEvidence } from '../model/explore-signal-contract';

const MAX_RECORDS = 100_000;
const MAX_BYTES = 64 * 1024 * 1024;

type RecordExport = {
  query: LogExploreQuery;
  window: ExactTimeWindow;
  page: LogHistoryEvidence['page'];
  columns: LogColumn[];
  standardize: boolean;
  t: TFunction;
};
type Page = LogHistoryEvidence['page'];

function exportRange(page: Page, query: LogExploreQuery, scope: LogExportScope) {
  const all = scope === 'all';
  if (all && page.totalElements > MAX_RECORDS) throw new LogExportError('recordLimit');
  if (page.content.length !== Math.min(page.size, page.totalElements - page.number * page.size))
    throw new LogExportError('changed');
  const ordinary = query.logCalculatedV2 === undefined && query.logSubquery === undefined;
  const size = all && ordinary ? 1000 : page.size;
  const first = all ? 0 : page.number;
  return { first, size, end: all ? Math.ceil(page.totalElements / size) : first + 1 };
}

function verifyRows(
  read: Pick<Page, 'content' | 'totalElements'>,
  page: Page,
  offset: number,
  size: number,
  seen: Set<string> | undefined
) {
  if (read.totalElements !== page.totalElements || read.content.length !== Math.min(size, page.totalElements - offset))
    throw new LogExportError('changed');
  for (const [i, row] of read.content.entries()) {
    const visible = page.content[offset + i - page.number * page.size];
    if (
      visible &&
      (row.logRecordUid !== visible.logRecordUid ||
        row.timeUnixNano !== visible.timeUnixNano ||
        row.observedTimeUnixNano !== visible.observedTimeUnixNano)
    )
      throw new LogExportError('changed');
    if (seen) {
      if (!row.logRecordUid || seen.has(row.logRecordUid)) throw new LogExportError('changed');
      seen.add(row.logRecordUid);
    }
  }
}

export async function recordDownload(
  { query, window, page, columns, standardize, t }: RecordExport,
  scope: LogExportScope,
  format: LogExportFormat,
  signal: AbortSignal
) {
  const fixed = { ...query, start: window.from, end: window.to, windowMode: undefined };
  const { first, size, end } = exportRange(page, query, scope);
  const seen = end - first > 1 ? new Set<string>() : undefined;
  const csv = format === 'csv';
  const separator = csv ? '\r\n' : ',\n';
  const chunks: BlobPart[] = [csv ? '\uFEFF' : '['];
  // Both the UTF-8 BOM and the JSON array framing take three bytes.
  let bytes = 3;
  for (let index = first; index < end; index++) {
    signal.throwIfAborted();
    const read = await readLogExportPage(fixed, index, size, format, signal);
    verifyRows(read, page, index * size, size, seen);
    const body = csv
      ? logPageCsv(read.content, columns, t, standardize, index === first, read.calculated)
      : read.source;
    const chunk = new Blob([index === first ? '' : separator, body]);
    bytes += chunk.size;
    if (bytes > MAX_BYTES) throw new LogExportError('size');
    chunks.push(chunk);
  }
  signal.throwIfAborted();
  if (!csv) chunks.push(']\n');
  const name = scope === 'all' ? 'all-matches' : `page-${page.number + 1}`;
  return {
    filename: `hertzbeat-logs-${name}.${format}`,
    data: new Blob(chunks, { type: csv ? 'text/csv;charset=utf-8' : 'application/json' })
  };
}
