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

import { serializeCsv } from '@/shared/browser-download';

export type LogExportCell = string | number | null | undefined;
export type LogExportScope = 'current' | 'all';
export type LogExportFormat = 'csv' | 'json';

export class LogExportError extends Error {
  constructor(readonly reason: 'changed' | 'limit' | 'recordLimit' | 'bounded' | 'size' | 'precision') {
    super(reason);
  }
}

function spreadsheetCell(value: LogExportCell): LogExportCell {
  if (value == null) return value;
  if (typeof value === 'number' && !Number.isInteger(value)) return value;
  const text = String(value);
  const longDecimal =
    /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/iu.test(text) && Math.abs(Number(text)) > Number.MAX_SAFE_INTEGER;
  if (longDecimal || /^[+-]?\d{16,}$/u.test(text.trim()) || /^0\d+$/u.test(text) || /^[\t\r\n]/u.test(text)) {
    return "'" + text;
  }
  return typeof value === 'number' ? value : text;
}

export function logExportCsv(headers: string[], rows: LogExportCell[][], includeHeader = true) {
  const used = new Set<string>();
  const labels = headers.map(header => {
    const base = String(spreadsheetCell(header));
    let label = base;
    for (let n = 1; used.has(serializeCsv([[label]])); n++) label = `${base}(${n})`;
    used.add(serializeCsv([[label]]));
    return label;
  });
  return serializeCsv([...(includeHeader ? [labels] : []), ...rows.map(row => row.map(spreadsheetCell))]);
}

export function resultDownload(name: string, format: LogExportFormat, source: unknown, csv: () => string) {
  const data =
    format === 'csv'
      ? new Blob(['\uFEFF', csv()], { type: 'text/csv;charset=utf-8' })
      : new Blob([JSON.stringify(source, null, 2), '\n'], { type: 'application/json' });
  return { filename: `hertzbeat-logs-${name}.${format}`, data };
}
