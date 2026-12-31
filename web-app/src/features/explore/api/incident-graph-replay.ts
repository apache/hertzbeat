/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { parseMetricConsole } from './explore-metric-schema';
import { loadMetricComposition } from './explore-metric-composition-api';
import { buildSignalApiPath } from './explore-signal-paths';
import { ExploreSignalContractError, type MetricConsole } from '../model/explore-signal-contract';
import type { MetricExploreQuery } from '../model/explore-query';
import type { IncidentMetricQuery } from '../model/incident-metric-query';
import { canonicalIncidentJson, type IncidentRead } from '../model/metric-incident';

function nativeMetricParams(path: string) {
  const params = new URLSearchParams(path.slice(path.indexOf('?') + 1));
  if (params.get('source') === 'external') params.delete('source');
  return Object.fromEntries(params);
}

function sourceKey(params: Record<string, string>) {
  const sorted = new URLSearchParams(params);
  const control = sorted.get('temporalAggregation');
  const prefix = control?.match(/^(?:rollup_samples:)?rollup_v2:/u)?.[0];
  if (control && prefix)
    sorted.set('temporalAggregation', prefix + canonicalIncidentJson(JSON.parse(control.slice(prefix.length))));
  if (sorted.get('source') === 'external') sorted.delete('source');
  sorted.sort();
  return sorted.toString();
}

export function captureMetricRead(path: string, data: MetricConsole): IncidentRead | undefined {
  if (
    !data.query ||
    !data.datasource ||
    data.errorMessage ||
    data.results?.status !== 200 ||
    !data.results.frames ||
    (data.emptyStateReason != null &&
      !['no_matching_metrics', 'current_time_range_no_data'].includes(data.emptyStateReason))
  )
    return undefined;
  return {
    params: nativeMetricParams(path),
    query: data.query,
    queryMode: data.queryMode,
    datasource: data.datasource,
    frames: data.results.frames
  };
}

export function retainedConsole(read: IncidentRead) {
  return parseMetricConsole({
    query: read.query,
    queryMode: read.queryMode,
    datasource: read.datasource,
    context: null,
    stats: null,
    emptyStateReason: null,
    errorMessage: null,
    results: { refId: null, status: 200, msg: null, frames: read.frames }
  });
}

export async function replayIncidentGraph(query: IncidentMetricQuery, reads: IncidentRead[]): Promise<MetricConsole> {
  const inputs = new Map(reads.map(read => [sourceKey(read.params), read]));
  const used = new Set<string>();
  let missingRead = false;
  const load = (source: MetricExploreQuery) => {
    const key = sourceKey(nativeMetricParams(buildSignalApiPath(source)));
    const read = inputs.get(key);
    if (!read) {
      missingRead = true;
      return Promise.reject(new ExploreSignalContractError());
    }
    used.add(key);
    return Promise.resolve(retainedConsole(read));
  };
  const data = query.metricPlan
    ? await loadMetricComposition(query, { from: query.start, to: query.end }, load)
    : await load(query);
  if (missingRead || used.size !== reads.length) throw new ExploreSignalContractError();
  return data;
}

export function uniqueIncidentReads(reads: IncidentRead[]) {
  const unique = new Map<string, IncidentRead>();
  for (const read of reads) {
    const key = sourceKey(read.params);
    const existing = unique.get(key);
    if (
      existing &&
      (existing.query !== read.query ||
        existing.datasource !== read.datasource ||
        existing.queryMode !== read.queryMode ||
        canonicalIncidentJson(existing.frames) !== canonicalIncidentJson(read.frames))
    )
      return [];
    unique.set(key, read);
  }
  return Array.from(unique.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, read]) => read);
}
