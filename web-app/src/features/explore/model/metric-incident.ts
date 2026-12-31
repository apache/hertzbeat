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
import { z } from 'zod';
import type { MetricConsole, IncidentRead } from './explore-signal-contract';
import type { IncidentMetricQuery } from './incident-metric-query';
import { metricResultState } from './explore-signal-model';
import { parseMetricView, visibleMetricSeries, metricPoints } from '@/platform/perses';

export type { IncidentRead } from './explore-signal-contract';
export type IncidentSignal = { query: IncidentMetricQuery; quickTitle: string | null; reads: IncidentRead[] };
export const incidentKey = z.string().uuid();
export const incidentSeverities = ['SEV1', 'SEV2', 'SEV3', 'SEV4', 'SEV5', 'UNKNOWN'] as const;
export type IncidentSeverity = (typeof incidentSeverities)[number];

export function canonicalIncidentJson(value: unknown) {
  return JSON.stringify(value, (_, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item
  );
}

export function measuredGraph(data: MetricConsole, query: IncidentMetricQuery) {
  const state = metricResultState(data);
  if (
    state.kind !== 'ready' ||
    data.composition?.sources.some(row => row.state !== 'ready') ||
    data.composition?.formulas.some(row => row.state !== 'ready')
  )
    return false;
  return visibleMetricSeries(state.series, parseMetricView(query.metricView)).some(row => metricPoints(row).length > 0);
}
