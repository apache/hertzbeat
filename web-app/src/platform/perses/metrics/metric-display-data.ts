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

import type { ExactTimeWindow } from '@/shared/query-context';
import type { HertzBeatMetricData } from '../datasource/hertzbeat-query-schema';
import type { MetricQueryRow } from './metric-plan';
import { metricNumber, type MetricSeries } from './metric-series';

type LegendSources = readonly Pick<MetricQueryRow, 'referenceJoin'>[];

export function metricDisplayData(
  series: MetricSeries[],
  timeWindow: ExactTimeWindow,
  groupBy?: string,
  sources?: LegendSources
): HertzBeatMetricData {
  const names = metricLegendNames(series, groupBy, sources);
  return {
    source: null,
    timeWindow,
    series: series.map((item, index) => ({
      ...item,
      displayName: names[index]!,
      points: item.points.flatMap(point => {
        const timestamp = metricNumber(point[0]);
        return timestamp == null ? [] : [{ timestamp, value: metricNumber(point[1]) ?? null }];
      })
    }))
  };
}

export function metricLegendGroup(rows: readonly { groupBy?: string | undefined }[] | undefined, fallback?: string) {
  if (!rows?.length) return fallback;
  const first = rows[0]?.groupBy;
  return rows.every(row => row.groupBy === first) ? first : undefined;
}

export function metricLegendNames(series: MetricSeries[], group?: string, sources: LegendSources = []) {
  const multipleSources = new Set(series.map(item => item.refId)).size > 1;
  const qualify = (item: MetricSeries, name: string) =>
    multipleSources && item.refId ? `${item.refId.toUpperCase()} · ${name}` : name;
  const keys = [...new Set(series.flatMap(item => Object.keys(item.labels)))].filter(key => key !== '__name__');
  const selected = new Set(
    sources.flatMap(({ referenceJoin }) => (referenceJoin ? [referenceJoin.field, ...referenceJoin.columns] : []))
  );
  const visible = keys
    .filter(key => selected.has(key) || new Set(series.map(item => item.labels[key])).size > 1)
    .sort();
  const sharedName = !series.some(item => item.alias) && new Set(series.map(item => item.name)).size === 1;
  if (group && sharedName && visible.every(key => key === group)) {
    const values = series.map(item => item.labels[group]);
    if (values.every((value): value is string => Boolean(value?.trim()))) {
      const names = values.map((value, index) => qualify(series[index]!, value));
      if (new Set(names).size === series.length) return names;
    }
  }
  const names = series.map(item => {
    const labels = visible
      .filter(key => Object.hasOwn(item.labels, key))
      .map(key => `${key}=${JSON.stringify(item.labels[key])}`)
      .join(', ');
    const title = item.alias ?? item.name;
    const name = labels ? (sharedName ? labels : `${title}{${labels}}`) : title;
    return qualify(item, name);
  });
  if (new Set(names).size === names.length) return names;
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return names.map((name, index) => (counts.get(name) === 1 ? name : series[index]!.key));
}
