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

import { logExportCsv } from './explore-log-export';
import { logSeverityLabel } from '@/shared/log-severity';
import type { TFunction } from 'i18next';
import type { CalculatedPageResponse, LogRow } from './explore-signal-contract';
import { logBody, logServiceName, logTimestampMs } from './explore-signal-model';
import { formatShortLocalTime } from '@/shared/time';
export { MAX_LOG_COLUMNS, DEFAULT_LOG_COLUMNS, logColumnId, validLogColumns } from '@/platform/perses';
export type { LogColumn, LogColumnControls } from '@/platform/perses';
import { DEFAULT_LOG_COLUMNS, logColumnId, logColumnSchema, type LogColumn } from '@/platform/perses';
export function logColumnLabel(value: LogColumn, t: TFunction, standardizeHeaders = true): string {
  if (value.kind === 'field') return fieldColumnLabel(value, t, standardizeHeaders);
  if (standardizeHeaders) return t(`explore.logColumns.fields.${value.kind}`);
  return value.kind === 'time' || value.kind === 'message' ? t(`explore.logColumns.fields.${value.kind}`) : value.kind;
}

function fieldColumnLabel(value: Extract<LogColumn, { kind: 'field' }>, t: TFunction, standardizeHeaders: boolean) {
  if (value.scope === 'resource' && value.path.join('.') === 'host.name')
    return standardizeHeaders ? t('explore.logFacets.core.host') : 'host';
  if (value.scope === 'attributes') return `@${value.path.join('.')}`;
  if (!standardizeHeaders) return `${value.scope === 'resource' ? 'resource.' : 'scope.'}${value.path.join('.')}`;
  return `${value.scope}[${value.path.map(part => JSON.stringify(part)).join('][')}]`;
}
export function logColumnValue(row: LogRow, value: LogColumn): string | undefined {
  if (value.kind === 'field') return scalarText(fieldColumnValue(row, value));
  if (value.kind === 'time') {
    const stamp = logTimestampMs(row);
    return stamp == null ? undefined : formatShortLocalTime(stamp, { milliseconds: true });
  }
  if (value.kind === 'message') return logBody(row) ?? undefined;
  if (value.kind === 'service') return logServiceName(row);
  if (value.kind === 'severity') return logSeverityLabel(row);
  return row[value.kind] ?? undefined;
}
export type LogCsvCalculated = {
  names: string[];
  values: CalculatedPageResponse['result']['rows'][number]['derived'][];
};

function logCsvValue(row: LogRow, column: LogColumn) {
  if (column.kind === 'time') return row.timeUnixNano ?? row.observedTimeUnixNano;
  if (column.kind === 'field') {
    const raw = fieldColumnValue(row, column);
    return typeof raw === 'number' ? raw : scalarText(raw);
  }
  if (column.kind === 'message' && typeof row.body === 'number') return row.body;
  return logColumnValue(row, column);
}

export function logPageCsv(
  rows: LogRow[],
  columns: LogColumn[],
  t: TFunction,
  standardizeHeaders = true,
  includeHeader = true,
  calculated?: LogCsvCalculated
) {
  const headers = [
    'logRecordUid',
    ...columns.map(column => (column.kind === 'time' ? 'timeUnixNano' : logColumnLabel(column, t, standardizeHeaders))),
    ...(calculated?.names.map(name => '#' + name) ?? [])
  ];
  return logExportCsv(
    headers,
    rows.map((row, index) => [
      row.logRecordUid,
      ...columns.map(column => logCsvValue(row, column)),
      ...(calculated?.names.map(name => {
        const value = calculated.values[index]?.[name];
        return typeof value === 'boolean' ? String(value) : value;
      }) ?? [])
    ]),
    includeHeader
  );
}

function scalarText(value: unknown) {
  if (typeof value === 'number' && !Number.isFinite(value)) return undefined;
  return typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number'
    ? String(value)
    : undefined;
}
export function availableLogColumns(
  rows: Pick<LogRow, 'resource' | 'attributes' | 'instrumentationScope'>[]
): LogColumn[] {
  const found = new Map<string, LogColumn>(
    [...DEFAULT_LOG_COLUMNS, { kind: 'traceId' } as const, { kind: 'spanId' } as const].map(value => [
      logColumnId(value),
      value
    ])
  );
  for (const row of rows)
    for (const scope of ['resource', 'attributes', 'instrumentationScope'] as const)
      collectColumns(row[scope], scope, [], found);
  return [...found.values()];
}
function collectColumns(
  value: unknown,
  scope: Extract<LogColumn, { kind: 'field' }>['scope'],
  path: string[],
  found: Map<string, LogColumn>
) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || path.length >= 8 || found.size >= 100) return;
  for (const [key, item] of Object.entries(value)) {
    if (found.size >= 100) break;
    const next = [...path, key];
    if (scalarText(item) !== undefined) {
      const candidate: LogColumn = { kind: 'field', scope, path: next };
      if (logColumnSchema.safeParse(candidate).success) found.set(logColumnId(candidate), candidate);
    } else collectColumns(item, scope, next, found);
  }
}

function fieldColumnValue(row: LogRow, value: Extract<LogColumn, { kind: 'field' }>) {
  let current: unknown = row[value.scope];
  for (const key of value.path) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, key)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
