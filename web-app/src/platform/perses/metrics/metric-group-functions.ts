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

import type { MetricCountFunction } from '@/shared/query-context/metric-series-function';
import { missingMetricSample, type MetricSourceResult } from './metric-composition';
import { evaluateMetricExpression } from './metric-expression';
import type { MetricFormulaNode } from './metric-formula';
import type { MetricQueryRow } from './metric-plan';
import { commonBucketEdges, metricNumber, type MetricSeries } from './metric-series';

function groupLabel(label: string) {
  const key = label.trim();
  // The metrics console maps dotted OTLP resource aliases to lower-case Prometheus labels.
  return key.includes('.')
    ? key
        .toLowerCase()
        .replace(/^resource:/u, '')
        .replace(/[.-]/gu, '_')
    : key;
}

export function withRequestedTags(series: MetricSeries[], groupBy: string) {
  // The row already identifies its metric. Native observation frames omit its synthetic __name__ label.
  const keys = groupBy
    .split(',')
    .map(groupLabel)
    .filter(key => key && key !== '__name__');
  return series.filter(s => keys.every(key => Object.hasOwn(s.labels, key) && s.labels[key] !== ''));
}

// Native nulls mark a break in submissions. A PromQL NaN marks a reported evaluation tick.
function reportedTimes(sources: MetricSourceResult[]) {
  const times = new Set<number>();
  for (const source of sources) {
    for (const series of source.series) {
      for (const [time, value] of series.points) {
        const timestamp = metricNumber(time);
        if (timestamp === undefined) continue;
        const reportedNaN = value === null && series.allowsGaps && !missingMetricSample(source, timestamp);
        if (metricNumber(value) !== undefined || reportedNaN) times.add(timestamp);
      }
    }
  }
  return times;
}

function countGroups(name: MetricCountFunction, series: MetricSeries[], reported: Set<number>): MetricSeries[] {
  const counts = new Map<number, number | null>();
  for (const group of series) {
    for (const [time, value] of group.points) {
      const timestamp = metricNumber(time);
      if (timestamp === undefined) continue;
      const finite = metricNumber(value);
      const prior = counts.get(timestamp) ?? 0;
      if (finite !== undefined) counts.set(timestamp, prior + Number(name === 'count_not_null' || finite !== 0));
      else if (!counts.has(timestamp)) counts.set(timestamp, reported.has(timestamp) ? 0 : null);
    }
  }
  if (!counts.size) return [];
  return [
    {
      key: name,
      name,
      labels: {},
      unit: '1',
      allowsGaps: true,
      bucketEdges: commonBucketEdges(series),
      points: [...counts].sort(([left], [right]) => left - right)
    }
  ];
}

export function evaluateMetricCount(
  name: MetricCountFunction,
  operand: MetricFormulaNode,
  sources: MetricSourceResult[],
  rows: MetricQueryRow[]
) {
  const result = evaluateMetricExpression('operand', operand, sources, rows);
  if (result.state === 'unavailable') return { reason: result.reason ?? ('source' as const) };
  if (result.series.some(s => s.histograms)) return { reason: 'samples' as const };
  return { series: countGroups(name, result.series, reportedTimes(sources)) };
}
