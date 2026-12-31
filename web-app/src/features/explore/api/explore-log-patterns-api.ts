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

import { apiMessageGet } from '@/core/http/api-message';
import type { ExactTimeWindow } from '@/shared/query-context';
import { buildSignalApiPath } from './explore-api';
import { parseLogPage } from './explore-log-schema';
import type { LogExploreQuery } from '../model/explore-query';

import { ExploreSignalContractError, type LogRow } from '../model/explore-signal-contract';

export const LOG_SAMPLE_PAGE_SIZE = 1000;
export const LOG_SAMPLE_LIMIT = 10_000;

export function buildLogPatternSamplePath(query: LogExploreQuery, window: ExactTimeWindow) {
  const path = buildSignalApiPath({
    ...query,
    windowMode: undefined,
    start: window.from,
    end: window.to,
    pageIndex: 0,
    sort: 'newest',
    logSort: undefined
  });
  const url = new URL(path, 'http://local');
  url.searchParams.set('pageSize', String(LOG_SAMPLE_PAGE_SIZE));
  return url.pathname + url.search;
}

export async function loadLogPatternSample(
  path: string,
  signal: AbortSignal,
  mode: 'patterns' | 'calculated' = 'patterns',
  expectedTotal?: number
) {
  const url = new URL(path, 'http://local');
  async function readPage(index: number) {
    signal.throwIfAborted();
    url.searchParams.set('pageIndex', String(index));
    const raw = await apiMessageGet(url.pathname + url.search, { signal, preserveErrorEnvelope: true });
    return parseLogPage(raw, index, LOG_SAMPLE_PAGE_SIZE);
  }
  const first = await readPage(0);
  if (expectedTotal !== undefined && first.totalElements !== expectedTotal)
    throw new ExploreSignalContractError('Log population changed since the result was displayed');
  if (mode === 'calculated') return first;
  const limit = Math.min(first.totalElements, LOG_SAMPLE_LIMIT);
  const content: LogRow[] = [];
  if (first.content.length !== Math.min(limit, LOG_SAMPLE_PAGE_SIZE))
    throw new ExploreSignalContractError('Incomplete pattern page');
  if (first.content.length === limit) return first;
  appendOrdered(content, first.content);
  for (let i = 1; content.length < limit; i++) {
    const page = await readPage(i);
    if (
      page.totalElements !== first.totalElements ||
      page.content.length !== Math.min(LOG_SAMPLE_PAGE_SIZE, limit - content.length)
    ) {
      throw new ExploreSignalContractError('Pattern sample changed during pagination');
    }
    appendOrdered(content, page.content);
  }
  return { totalElements: first.totalElements, content };
}

// Verify the whole sequence for a multi-page sample, including overlaps after the first row.
function appendOrdered(content: LogRow[], page: LogRow[]) {
  for (const row of page) {
    const previous = content.at(-1);
    if (previous && !follows(previous, row)) throw new ExploreSignalContractError('Unstable pattern sample order');
    content.push(row);
  }
}

// The historical reader orders by native timestamp and record UID, both descending.
function follows(previous: LogRow, next: LogRow) {
  if (!previous.timeUnixNano || !next.timeUnixNano) return false;
  const a = BigInt(previous.timeUnixNano),
    b = BigInt(next.timeUnixNano);
  if (a !== b) return a > b;
  if (!previous.logRecordUid || !next.logRecordUid) return false;
  return previous.logRecordUid > next.logRecordUid;
}
