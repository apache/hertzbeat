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

import { z } from 'zod';
import { nativeMonitorUnit } from '@/shared/native-monitor-unit';
import { apiMessageGet } from '@/core/http/api-message';
import type { HertzBeatMetricQuery, HertzBeatQueryOutcome } from './hertzbeat-query-contract';
import {
  HertzBeatResponseContractError,
  HertzBeatResponseStateError,
  type HertzBeatMetricData
} from './hertzbeat-query-schema';

const sample = z.object({
  monitor: z.object({ id: z.number().int().positive().safe(), app: z.string(), name: z.string() }),
  unit: z.string().nullable(),
  intervalSeconds: z.number().int().positive().nullish(),
  result: z.object({
    points: z
      .array(
        z.object({ timestamp: z.number().int().safe(), value: z.number().finite(), dimension: z.string().nullable() })
      )
      .max(1200),
    truncated: z.boolean()
  })
});

export async function queryNativeMonitorMetric(
  query: HertzBeatMetricQuery,
  signal?: AbortSignal
): Promise<HertzBeatQueryOutcome<HertzBeatMetricData>> {
  const source = query.metric.monitor;
  if (!source || source.mode !== 'fixed') throw new HertzBeatResponseStateError('invalid_request');
  const series = new Map<string, HertzBeatMetricData['series'][number]>();
  const sampleRanges: NonNullable<HertzBeatMetricData['sampleRanges']> = [];
  let truncated = false;
  for (const id of source.ids) {
    const entry = await monitorSamples(query, source, id, signal);
    const span = appendPoints(series, entry, source, query.timeWindow);
    truncated ||= entry.result.truncated || span.truncated;
    const count = entry.result.points.length;
    sampleRanges.push({ id, name: entry.monitor.name, count, range: count ? { from: span.from, to: span.to } : null });
  }
  const lines = [...series.values()];
  const shortNames = lines.map(line => line.displayName);
  for (const line of lines) {
    if (shortNames.indexOf(line.displayName) !== shortNames.lastIndexOf(line.displayName)) {
      line.displayName = line.name;
    }
  }
  return series.size
    ? {
        state: 'ready',
        data: {
          source: 'GreptimeDB',
          timeWindow: query.timeWindow,
          series: lines,
          ...(truncated || query.timeWindow.to - query.timeWindow.from >= 86_400_000 ? { sampleRanges } : {})
        },
        truncated
      }
    : { state: 'empty', truncated: false };
}

type NativeSource = NonNullable<HertzBeatMetricQuery['metric']['monitor']>;
async function monitorSamples(query: HertzBeatMetricQuery, source: NativeSource, id: number, signal?: AbortSignal) {
  const params = new URLSearchParams({
    app: source.app,
    group: source.group,
    field: query.metric.name,
    start: String(query.timeWindow.from),
    end: String(query.timeWindow.to)
  });
  if (source.dimension) params.set('dimension', source.dimension);
  const raw = await apiMessageGet('/api/signal/dashboard-monitors/' + id + '/samples?' + params.toString(), {
    signal: signal ?? null
  });
  const entry = sample.safeParse(raw);
  if (!entry.success || entry.data.monitor.id !== id || entry.data.monitor.app !== source.app)
    throw new HertzBeatResponseContractError();
  return { ...entry.data, unit: nativeMonitorUnit(source.app, source.group, query.metric.name, entry.data.unit) };
}
function appendPoints(
  series: Map<string, HertzBeatMetricData['series'][number]>,
  entry: z.infer<typeof sample>,
  source: Extract<NativeSource, { mode: 'fixed' }>,
  window: HertzBeatMetricQuery['timeWindow']
) {
  const id = entry.monitor.id;
  let truncated = false;
  let from = window.to;
  let to = window.from;
  for (const point of entry.result.points) {
    if (point.timestamp < window.from || point.timestamp > window.to) throw new HertzBeatResponseContractError();
    from = Math.min(from, point.timestamp);
    to = Math.max(to, point.timestamp);
    const key = JSON.stringify([id, point.dimension]);
    let line = series.get(key);
    if (!line) {
      if (series.size >= 32) {
        truncated = true;
        continue;
      }
      line = createSeries(entry, source, key, point.dimension);
      series.set(key, line);
    }
    line.points.push({ timestamp: point.timestamp, value: point.value });
  }
  return { truncated, from, to };
}

function createSeries(
  entry: z.infer<typeof sample>,
  source: Extract<NativeSource, { mode: 'fixed' }>,
  key: string,
  dimensionValue: string | null
): HertzBeatMetricData['series'][number] {
  const { id, name } = entry.monitor;
  const suffix = dimensionValue === null ? '' : ' · ' + dimensionValue;
  const labels: Record<string, string> = { hertzbeat_monitor_id: String(id) };
  if (source.dimension && dimensionValue !== null) labels[source.dimension] = dimensionValue;
  return {
    key,
    name: name + ' (#' + id + ')' + suffix,
    displayName: source.ids.length === 1 && dimensionValue ? dimensionValue : name + suffix,
    unit: entry.unit ?? undefined,
    ...(entry.intervalSeconds ? { collectionIntervalMs: entry.intervalSeconds * 1000 } : {}),
    labels,
    points: []
  };
}
