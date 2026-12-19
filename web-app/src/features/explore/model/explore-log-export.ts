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

import { normalizeLogBucketValue, type LogAnalysisGroup, type LogAnalysisResult } from '@/platform/perses';
import type { LogRow } from './explore-signal-contract';
import { serializeCsv } from '@/shared/browser-download';

type LogExportCell = string | number | null | undefined;
type LogExportFormat = 'csv' | 'json';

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

function logExportCsv(headers: string[], rows: LogExportCell[][]) {
  const used = new Set<string>();
  const labels = headers.map(header => {
    const base = String(spreadsheetCell(header));
    let label = base;
    for (let n = 1; used.has(serializeCsv([[label]])); n++) label = `${base}(${n})`;
    used.add(serializeCsv([[label]]));
    return label;
  });
  return serializeCsv([labels, ...rows.map(row => row.map(spreadsheetCell))]);
}

export function resultDownload(name: string, format: LogExportFormat, source: unknown, csv: () => string) {
  const data =
    format === 'csv'
      ? new Blob(['\uFEFF', csv()], { type: 'text/csv;charset=utf-8' })
      : new Blob([JSON.stringify(source, null, 2), '\n'], { type: 'application/json' });
  return { filename: `hertzbeat-logs-${name}.${format}`, data };
}

export function pageCsv(rows: LogRow[]) {
  return logExportCsv(
    ['timeUnixNano', 'severityText', 'service.name', 'traceId', 'spanId', 'body'],
    rows.map(row => {
      const service = row.resource?.['service.name'];
      return [
        row.timeUnixNano,
        row.severityText,
        typeof service === 'string' ? service : null,
        row.traceId,
        row.spanId,
        typeof row.body === 'string' ? row.body : JSON.stringify(row.body)
      ];
    })
  );
}

function measurementCells(measurement: LogAnalysisGroup['measurement']): LogExportCell[] {
  return measurement ? [measurement.value, measurement.state, measurement.sampleCount] : [];
}

function groupRows(data: LogAnalysisResult, dimensions: string[], group: LogAnalysisGroup): LogExportCell[][] {
  const keys = group.keys ?? [group];
  const identity = dimensions.flatMap((_, i) => [keys[i]?.value, keys[i]?.kind]);
  if (data.view !== 'timeseries') {
    const additional = group.additionalMeasurements ?? [];
    return [
      [...identity, group.count, ...measurementCells(group.measurement), ...additional.flatMap(measurementCells)]
    ];
  }
  return group.buckets.map(bucket => {
    const value = bucket.measurement ? bucket.measurement.value : bucket.count;
    const rate =
      data.transform && data.intervalMs ? [normalizeLogBucketValue(value, data.intervalMs, data.transform)] : [];
    return [...identity, bucket.start, data.intervalMs, bucket.count, ...measurementCells(bucket.measurement), ...rate];
  });
}

export function analysisCsv(data: LogAnalysisResult) {
  const dimensions = data.grouping?.dimensions.map(d => d.field) ?? [data.field?.id ?? 'group'];
  const measures = [...(data.measure ? [data.measure] : []), ...(data.additionalMeasures ?? [])];
  const series = data.view === 'timeseries';
  const headers = [
    ...dimensions.flatMap(field => [field, field + '.kind']),
    ...(series ? ['bucketStartMs', 'intervalMs'] : []),
    'count',
    ...measures.flatMap(m => {
      const id = `${m.function}(${m.field})`;
      return [id, id + '.state', id + '.sampleCount'];
    }),
    ...(data.transform ? ['perSecond'] : [])
  ];
  const rows = data.groups.flatMap(group => groupRows(data, dimensions, group));
  return logExportCsv(headers, rows);
}
