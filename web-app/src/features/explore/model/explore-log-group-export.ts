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
import type { CalculatedAnalysisResponse } from './explore-calculated-analysis-contract';
import type { LogTransactionsResult } from './explore-log-transactions-result';
import { logExportCsv, type LogExportCell } from './explore-log-export';

export function transactionCsv(data: LogTransactionsResult) {
  const instances = data.request.version === 2;
  return logExportCsv(
    [
      data.request.field.id,
      ...(instances ? ['instanceId', 'startObserved', 'endObserved'] : []),
      'seedCount',
      'relatedCount',
      'firstTimeUnixNano',
      'lastTimeUnixNano',
      'durationNanos',
      'maximumSeverity'
    ],
    data.items.map(item => [
      item.identity,
      ...(item.instance
        ? [item.instance.id, String(item.instance.startObserved), String(item.instance.endObserved)]
        : []),
      item.seedCount,
      item.relatedCount,
      item.firstTimeUnixNano,
      item.lastTimeUnixNano,
      item.durationNanos,
      item.maximumSeverity
    ])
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
      [
        ...(data.view === 'hierarchy' ? [keys.length] : []),
        ...identity,
        group.count,
        ...measurementCells(group.measurement),
        ...additional.flatMap(measurementCells)
      ]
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
    ...(data.view === 'hierarchy' ? ['depth'] : []),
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

export function completeLogGroups(data: LogAnalysisResult | CalculatedAnalysisResponse['result']) {
  if (data.truncated) return false;
  let groups = data.groups;
  if (data.view === 'hierarchy') {
    // Prefix counts overlap. Only the deepest keys represent disjoint groups.
    const depth = data.grouping?.dimensions.length;
    if (!depth) return false;
    groups = data.groups.filter(group => group.keys?.length === depth);
  }
  return groups.reduce((total, group) => total + group.count, 0) === data.matchingTotal;
}

export type LoadAllLogGroups = (data: LogAnalysisResult, signal: AbortSignal) => Promise<LogAnalysisResult>;

export function resolveAllGroupExport(data: LogAnalysisResult, loadAll?: LoadAllLogGroups) {
  if (!data.truncated) return completeLogGroups(data);
  return data.view === 'hierarchy' ? undefined : loadAll;
}
