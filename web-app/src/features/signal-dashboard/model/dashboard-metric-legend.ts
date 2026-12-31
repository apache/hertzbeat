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

import type { HertzBeatMetricQuery, HertzBeatMetricQueryOutcome } from '@/platform/perses';
type Series = Extract<HertzBeatMetricQueryOutcome, { state: 'ready' }>['data']['series'];

// Only change the caption. Selection, comparison and downloads keep the original key and labels.
export function dashboardMetricLegend(series: Series, metric: HertzBeatMetricQuery['metric']): Series {
  const first = series[0];
  if (
    !first ||
    metric.monitor ||
    metric.referenceJoin ||
    series.some(row => row.displayName !== undefined || row.name !== first.name)
  )
    return series;
  const keys =
    series.length === 1
      ? [metric.groupBy]
      : new Set([
          metric.groupBy,
          'instance',
          'host.name',
          'host_name',
          'mountpoint',
          'target',
          ...Object.keys(first.labels).sort()
        ]);
  for (const key of keys) {
    if (!key || key === '__name__' || !Object.hasOwn(first.labels, key)) continue;
    const labels = series.map(row => row.labels[key]);
    if (labels.every(label => typeof label === 'string' && label.trim()) && new Set(labels).size === series.length)
      return series.map((row, index) => ({ ...row, displayName: labels[index]! }));
  }
  return series;
}
