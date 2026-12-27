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

import { metricPoints, type MetricSeries } from './metric-series';
import type { MetricView } from './metric-view';
import { metricSampleTotal } from './metric-sample-total';
export type MetricSplitGroup = {
  key: string;
  values: (string | undefined)[];
  value: string | undefined;
  series: MetricSeries[];
  average?: number | undefined;
};
export function metricSplitDimensions(splitBy: MetricView['splitBy']): string[] {
  return Array.isArray(splitBy) ? splitBy : splitBy ? [splitBy] : [];
}
export function metricSplitTitle(dimensions: string[], values: MetricSplitGroup['values'], missingLabel: string) {
  return dimensions.map((name, i) => `${name}: ${values[i] === '' ? '""' : (values[i] ?? missingLabel)}`).join(' · ');
}
function metricSplitLabels(series: MetricSeries[]) {
  return [...new Set(series.flatMap(item => Object.keys(item.labels)))].filter(key => key !== '__name__').sort();
}
export function splitMetricSeries(series: MetricSeries[], view: MetricView, rankingSeries = series) {
  const labels = metricSplitLabels(series);
  const dimensions = metricSplitDimensions(view.splitBy);
  const rankBy =
    view.splitRankBy && rankingSeries.some(item => item.refId === view.splitRankBy && metricPoints(item).length)
      ? view.splitRankBy
      : series.find(item => item.refId && metricPoints(item).length)?.refId;
  if (!dimensions.some(key => labels.includes(key))) return { labels, dimensions, groups: [], total: 0, rankBy };
  const groups = [...splitBuckets(series, dimensions).values()];
  const ranked = splitBuckets(
    rankingSeries.filter(item => item.refId === rankBy),
    dimensions
  );
  for (const group of groups) {
    const samples = ranked.get(group.key)?.series.flatMap(item => metricPoints(item).map(point => point.value));
    if (samples?.length) group.average = metricSampleTotal(samples, true);
  }
  groups.sort((a, b) => {
    if (a.average === undefined) return b.average === undefined ? 0 : 1;
    if (b.average === undefined) return -1;
    return (view.splitOrder === 'bottom' ? a.average - b.average : b.average - a.average) || a.key.localeCompare(b.key);
  });
  return { labels, dimensions, rankBy, total: groups.length, groups: groups.slice(0, view.splitLimit ?? 12) };
}
function splitBuckets(series: MetricSeries[], dimensions: string[]) {
  const groups = new Map<string, MetricSplitGroup>();
  for (const item of series) {
    const values = dimensions.map(label => (Object.hasOwn(item.labels, label) ? item.labels[label] : undefined));
    const key = JSON.stringify(values);
    const existing = groups.get(key);
    if (existing) existing.series.push(item);
    else groups.set(key, { key, values, value: values[0], series: [item] });
  }
  return groups;
}
export function metricSplitDomain(groups: Pick<MetricSplitGroup, 'series' | 'value'>[]) {
  const values = groups.flatMap(group =>
    group.series.flatMap(series => metricPoints(series).map(point => point.value))
  );
  if (!values.length) return undefined;
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const padding = min === max ? Math.abs(min) * 0.01 || 1 : 0;
  return { min: Math.max(-Number.MAX_VALUE, min - padding), max: Math.min(Number.MAX_VALUE, max + padding) };
}
