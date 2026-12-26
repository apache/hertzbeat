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

import {
  comparisonValues,
  formulaOnlyValues,
  logQuerySetValues,
  type ComparisonSource,
  type LogAnalysisResult,
  type LogComparisonResult,
  type LogQuerySet,
  type LogQuerySetResult
} from '@/platform/perses';
import type { CalculatedAnalysisResponse } from './explore-calculated-analysis-contract';
import { logExportCsv, type LogExportCell } from './explore-log-export';

type ExportGroup = {
  keys: readonly { field: string; kind: string; value: LogExportCell | boolean }[];
  summary: LogExportCell[];
  buckets: { start: number; cells: LogExportCell[] }[];
};

function groupedCsv(fields: string[], columns: string[], groups: ExportGroup[], interval: number | null) {
  const headers = [...fields.flatMap(id => [id, id + '.kind']), 'row', 'bucketStartMs', 'intervalMs', ...columns];
  const rows = groups.flatMap(group => {
    const identity = fields.flatMap(field => {
      const key = group.keys.find(item => item.field === field);
      return [typeof key?.value === 'boolean' ? String(key.value) : key?.value, key?.kind];
    });
    return [
      [...identity, 'group', null, null, ...group.summary],
      ...group.buckets.map(bucket => [...identity, 'bucket', bucket.start, interval, ...bucket.cells])
    ];
  });
  return logExportCsv(headers, rows);
}

export function comparisonCsv(data: LogComparisonResult, visible: ComparisonSource[]) {
  const fields =
    data.analysis.grouping?.dimensions.map(d => d.field) ?? (data.analysis.field ? [data.analysis.field.id] : []);
  const totals = comparisonValues(data);
  const points = comparisonValues(data, true);
  const additional = visible
    .filter(id => id !== 'formula')
    .flatMap(id =>
      (data.analysis.additionalMeasures ?? []).map((measure, index) => ({
        id,
        index,
        label: id + '.' + measure.function + '(' + measure.field + ')'
      }))
    );
  return groupedCsv(
    fields,
    [...visible, ...additional.map(item => item.label)],
    data.groups.map(group => ({
      keys: group.keys,
      summary: [
        ...visible.map(id => totals(group, id)),
        ...additional.map(({ id, index }) => group[id].additionalMeasurements?.[index]?.value)
      ],
      buckets: group.buckets.map(bucket => ({
        start: bucket.start,
        cells: [...visible.map(id => points(bucket, id)), ...additional.map(() => null)]
      }))
    })),
    data.intervalMs
  );
}

export function formulaCsv(data: LogAnalysisResult, formula: string, hidden: readonly ComparisonSource[]) {
  const field = data.field?.id ?? 'group';
  const fields = data.grouping?.dimensions.map(d => d.field) ?? [field];
  const visible = (['a', 'formula'] as const).filter(id => !hidden.includes(id));
  const cells = (a: number | null, value: number | null) => visible.map(id => (id === 'a' ? a : value));
  const groups = formulaOnlyValues(data, formula).groups.map(({ group, a, value, buckets }) => ({
    keys: group.keys ?? [{ field, kind: group.kind!, value: group.value }],
    summary: cells(a, value),
    buckets: buckets.map(bucket => ({ start: bucket.start, cells: cells(bucket.a, bucket.value) }))
  }));
  return groupedCsv(fields, visible, groups, data.intervalMs);
}

export function querySetCsv(data: LogQuerySetResult, formulas?: LogQuerySet['formulas']) {
  const { groups, visible } = logQuerySetValues(data, formulas);
  const fields = [
    ...new Set(
      data.sources.flatMap(
        ({ analysis }) => analysis.grouping?.dimensions.map(d => d.field) ?? (analysis.field ? [analysis.field] : [])
      )
    )
  ];
  const definitions = [...data.sources, ...data.formulas];
  const labels = visible.map(id => {
    const alias = definitions.find(item => item.refId === id)?.alias;
    return alias && alias !== id ? id + ' (' + alias + ')' : id;
  });
  return groupedCsv(
    fields,
    labels,
    (visible.length ? groups : []).map(group => {
      const cells = (values: Record<string, number | null>) =>
        visible.map(id => (group.visible.includes(id) ? values[id] : null));
      return {
        keys: group.keys,
        summary: cells(group.values),
        buckets: group.buckets.map(bucket => ({ start: bucket.start, cells: cells(bucket.values) }))
      };
    }),
    data.intervalMs
  );
}

export function calculatedAnalysisCsv(data: CalculatedAnalysisResponse) {
  const { operation } = data.executed;
  const { groups, intervalMs } = data.result;
  const measure = operation.measure;
  const columns = measure ? ['count', measure.function + '(' + measure.field + ')', 'state', 'sampleCount'] : ['count'];
  const cells = (row: Pick<(typeof groups)[number], 'count' | 'measurement'>) =>
    measure ? [row.count, row.measurement?.value, row.measurement?.state, row.measurement?.sampleCount] : [row.count];
  return groupedCsv(
    operation.grouping.map(d => d.field),
    columns,
    groups.map(group => ({
      keys: group.keys,
      summary: cells(group),
      buckets: group.buckets.map(bucket => ({ start: bucket.start, cells: cells(bucket) }))
    })),
    intervalMs
  );
}
