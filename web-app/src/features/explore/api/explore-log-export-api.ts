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

import { z } from 'zod';
import { apiFetch } from '@/core/http/http-client';
import type { LogExploreQuery } from '../model/explore-query';
import type { LogCsvCalculated } from '../model/explore-log-columns';
import { LogExportError, type LogExportFormat } from '../model/explore-log-export';
import type { LogRow } from '../model/explore-signal-contract';
import { buildSignalApiPath } from './explore-signal-paths';
import { logRowSchema, parseLogPage } from './explore-log-schema';
import { buildCalculatedPageRequest, parseCalculatedPageResponse } from './explore-log-calculated-v2-api';
import { buildSubqueryPageRequest, parseSubqueryPageResponse } from './explore-log-subquery-api';
import { scalar } from './explore-log-calculated-v2-executed';

const envelopeSchema = z.object({ code: z.literal(0), data: z.unknown() });
const rawLog = z.object({ body: z.unknown() }).catchall(z.unknown());
const listSource = z.object({ content: z.array(rawLog) });
const projectedSource = z.object({
  result: z.object({ rows: z.array(z.object({ log: rawLog, derived: z.unknown() })) })
});
const derivedValues = z.record(z.string(), scalar);
type ExportPage = { content: LogRow[]; totalElements: number; calculated?: LogCsvCalculated };
const jsonWithSource = JSON as JSON & {
  rawJSON?: (source: string) => { rawJSON: string };
  isRawJSON?: (value: unknown) => value is { rawJSON: string };
};

function unsafeNumber(value: unknown): boolean {
  if (typeof value === 'number') return Number.isInteger(value) && !Number.isSafeInteger(value);
  return value !== null && typeof value === 'object' && Object.values(value).some(unsafeNumber);
}

function scalarTokensAsText(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, token: unknown) => (jsonWithSource.isRawJSON?.(token) ? token.rawJSON : token))
  );
}

function exactLog(log: z.infer<typeof rawLog>) {
  // Keep numeric tokens inside a structured message as JSON. Scalar CSV fields use their original decimal text.
  const body = log.body !== null && typeof log.body === 'object' ? JSON.stringify(log.body) : log.body;
  return logRowSchema.parse(scalarTokensAsText({ ...log, body }));
}

function exactCsvRows(
  text: string,
  projected: boolean,
  calculated?: LogCsvCalculated
): Omit<ExportPage, 'totalElements'> {
  const decoded: unknown = JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || Number.isSafeInteger(value)) return value;
    if (!context?.source || !jsonWithSource.rawJSON || !jsonWithSource.isRawJSON) throw new LogExportError('precision');
    return jsonWithSource.rawJSON(context.source);
  });
  const { data } = envelopeSchema.parse(decoded);
  if (!projected) return { content: listSource.parse(data).content.map(exactLog) };
  const { rows } = projectedSource.parse(data).result;
  const content = rows.map(row => exactLog(row.log));
  if (!calculated) return { content };
  return {
    content,
    calculated: {
      names: calculated.names,
      values: rows.map(row => derivedValues.parse(scalarTokensAsText(row.derived)))
    }
  };
}
function projectedPage(result: { totalElements: number; rows: { log: LogRow }[] }) {
  return { content: result.rows.map(row => row.log), totalElements: result.totalElements };
}

function exportRequest(query: LogExploreQuery, pageIndex: number, pageSize: number) {
  const scoped = { ...query, pageIndex };
  if (query.logSubquery !== undefined) {
    const request = buildSubqueryPageRequest(scoped);
    return {
      path: '/api/logs/subquery/query',
      request,
      parse: (value: unknown) => projectedPage(parseSubqueryPageResponse(value, request).result)
    };
  }
  if (query.logCalculatedV2 !== undefined) {
    const request = buildCalculatedPageRequest(scoped);
    return {
      path: '/api/logs/calculated/query',
      request,
      parse: (value: unknown) => {
        const { result, executed } = parseCalculatedPageResponse(value, request);
        const names = executed.calculatedFields.fields.flatMap(field => field.outputs.map(output => output.name));
        return { ...projectedPage(result), calculated: { names, values: result.rows.map(row => row.derived) } };
      }
    };
  }
  const url = new URL(buildSignalApiPath(scoped), 'http://local');
  url.searchParams.set('pageSize', String(pageSize));
  return {
    path: url.pathname + url.search,
    request: undefined,
    parse: (value: unknown) => parseLogPage(value, pageIndex, pageSize)
  };
}

export async function readLogExportPage(
  query: LogExploreQuery,
  pageIndex: number,
  pageSize: number,
  format: LogExportFormat,
  signal: AbortSignal
) {
  const { path, request, parse } = exportRequest(query, pageIndex, pageSize);
  const response = await apiFetch(
    path,
    request
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal }
      : { signal }
  );
  if (!response.ok) throw new Error('Log export read failed');
  const source = await response.text();
  const ordinary: unknown = JSON.parse(source);
  const page: ExportPage = parse(envelopeSchema.parse(ordinary).data);
  // The raw source remains intact. Only the spreadsheet projection needs exact integer tokens as text.
  const projection =
    format === 'csv' && unsafeNumber(page) ? exactCsvRows(source, Boolean(request), page.calculated) : page;
  return { ...projection, totalElements: page.totalElements, source };
}
