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

type Cell = string | number | null | undefined;

function longDecimal(text: string) {
  const match = /^[+-]?(\d*)(?:\.(\d+))?(?:e[+-]?\d+)?$/iu.exec(text);
  if (!match) return false;
  const digits = (match[1]! + (match[2] ?? '')).replace(/^0+/u, '');
  return digits.length > 15 || Math.abs(Number(text)) >= 1e15;
}

/** Keep the reported decimal when a spreadsheet would round its significant digits. */
export function metricCsvValue(reported: unknown, numeric: number) {
  if (typeof reported !== 'string') return numeric;
  const text = reported.trim();
  return longDecimal(text) ? text : numeric;
}

function spreadsheetCell(value: Cell): Cell {
  if (typeof value === 'number')
    return Number.isInteger(value) && Math.abs(value) >= 1e15 ? "'" + String(value) : value;
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return /^[\t\r\n]/u.test(value) || /^0\d+$/u.test(text) || /^\d+e[+-]?\d+$/iu.test(text) || longDecimal(text)
    ? "'" + value
    : value;
}

export function serializeResultCsv(rows: readonly (readonly Cell[])[]) {
  return serializeCsv(rows.map(row => row.map(spreadsheetCell)));
}
