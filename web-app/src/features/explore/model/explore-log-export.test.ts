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

import { expect, it } from 'vitest';
import type { LogAnalysisResult } from '@/platform/perses';
import type { TFunction } from 'i18next';
import { logPageCsv } from './explore-log-columns';
import { formulaCsv } from './explore-log-analysis-export';
import { completeLogGroups, resolveAllGroupExport } from './explore-log-group-export';
import { analysisCsv } from './explore-log-group-export';
import { logExportCsv, resultDownload } from './explore-log-export';
import type { LogRow } from './explore-signal-contract';

function pageCsv(rows: LogRow[]) {
  return logPageCsv(
    rows,
    [
      { kind: 'time' },
      { kind: 'severity' },
      { kind: 'service' },
      { kind: 'traceId' },
      { kind: 'spanId' },
      { kind: 'message' }
    ],
    ((key: string) => key) as TFunction
  );
}
const row = (body: LogRow['body'], service: string, severity: string, uid: string): LogRow => ({
  logRecordUid: uid,
  timeUnixNano: '1790143011000000000',
  observedTimeUnixNano: null,
  severityNumber: 9,
  severityText: severity,
  body,
  attributes: null,
  droppedAttributesCount: null,
  traceId: null,
  spanId: null,
  traceFlags: null,
  resource: { 'service.name': service },
  resourceSchemaUrl: null,
  instrumentationScope: null,
  scopeSchemaUrl: null
});

it('preserves decimal identifiers, quotes and literal formula prefixes in CSV', () => {
  const rows = [
    { ...row('=1+2', '0007', 'INFO', 'a'), traceId: '12345678901234567890' },
    row('safe, "quoted" text', ' @checkout', 'WARN', 'b'),
    row({ value: 'x' }, 'checkout', 'INFO', 'c')
  ];
  const csv = pageCsv(rows);
  expect(csv.split('\r\n')).toHaveLength(4);
  expect(csv).toContain('"\'1790143011000000000","INFO","\'0007","\'12345678901234567890","","\'=1+2"');
  expect(csv).toContain('"\' @checkout"');
  expect(csv).toContain('"safe, ""quoted"" text"');
  expect(csv).toContain('"{""value"":""x""}"');
});

it('preserves multiline bodies and indentation within quoted CSV fields', () => {
  const csv = pageCsv([
    row('first line\r\n  at foo("bar")\n    at baz()', 'checkout', 'WARN', 'a'),
    row('\n =1+2', 'checkout', 'INFO', 'b')
  ]);
  expect(csv).toContain('"first line\r\n  at foo(""bar"")\n    at baz()"');
  expect(csv).toContain('"\'\n =1+2"');
});

it('keeps group keys, count and interval fields paired with the returned result', () => {
  const group = { kind: 'all' as const, value: null, count: 12, buckets: [] };
  const result: LogAnalysisResult = {
    window: { start: 10000, end: 20000 },
    field: null,
    view: 'groups',
    limit: 20,
    order: 'count-desc',
    minCount: 1,
    matchingTotal: 12,
    truncated: false,
    intervalMs: null,
    groups: [group]
  };
  expect(analysisCsv(result)).toBe('"group","group.kind","count"\r\n"","all","12"');
  const seriesData: LogAnalysisResult = {
    ...result,
    view: 'timeseries',
    intervalMs: 10000,
    transform: 'throughput',
    groups: [{ ...group, buckets: [{ start: 10000, count: 12 }] }]
  };
  const series = analysisCsv(seriesData);
  expect(formulaCsv(seriesData, 'a * 2', [])).toContain('"bucket","10000","10000","1.2","2.4"');
  expect(formulaCsv(seriesData, 'a * 2', ['a'])).toContain('"bucket","10000","10000","2.4"');
  expect(completeLogGroups(seriesData)).toBe(true);
  expect(resolveAllGroupExport({ ...seriesData, matchingTotal: 13 })).toBe(false);
  expect(resolveAllGroupExport({ ...seriesData, truncated: true })).toBeUndefined();
  expect(series).toBe(
    '"group","group.kind","bucketStartMs","intervalMs","count","perSecond"\r\n"","all","10000","10000","12","1.2"'
  );
});

it('does not serialize the spreadsheet variant for JSON downloads', () => {
  const download = resultDownload('page', 'json', [{ body: '=original' }], () => {
    throw new Error('unexpected CSV');
  });
  expect(download.filename).toBe('hertzbeat-logs-page.json');
  expect(download.data.type).toBe('application/json');
});

it('offers a complete hierarchy only when the deepest returned prefixes cover every match', () => {
  const dimensions = [
    { field: 'builtin:serviceName', limit: 2 },
    { field: 'attribute:id', limit: 1 }
  ];
  const keys = dimensions.map(({ field }) => ({ field, kind: 'value' as const, value: 'one' }));
  const prefix = { kind: null, value: null, keys: keys.slice(0, 1), count: 2, buckets: [] };
  const data: LogAnalysisResult = {
    window: { start: 1000, end: 2000 },
    field: null,
    limit: 2,
    order: 'count-desc',
    minCount: 1,
    matchingTotal: 2,
    truncated: false,
    intervalMs: null,
    view: 'hierarchy',
    grouping: { version: 1, dimensions },
    groups: [prefix, { ...prefix, keys }]
  };
  expect(analysisCsv(data).split('\r\n')).toEqual([
    '"depth","builtin:serviceName","builtin:serviceName.kind","attribute:id","attribute:id.kind","count"',
    '"1","one","value","","","2"',
    '"2","one","value","one","value","2"'
  ]);
  expect(resolveAllGroupExport({ ...data, truncated: true }, () => Promise.resolve(data))).toBeUndefined();
  expect(completeLogGroups(data)).toBe(true);
  expect(completeLogGroups({ ...data, truncated: true })).toBe(false);
  expect(completeLogGroups({ ...data, groups: [prefix, { ...prefix, keys, count: 1 }] })).toBe(false);
});

it('disambiguates final spreadsheet labels while preserving newlines inside quoted cells', () => {
  expect(logExportCsv(['@field', "'@field", 'line\nbreak', 'linebreak'], [])).toBe(
    `"'@field","'@field(1)","line\nbreak","linebreak"`
  );
});
