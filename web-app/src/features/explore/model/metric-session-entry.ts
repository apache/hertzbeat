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

import { parseMetricPlan, type MetricPlan } from '@/platform/perses';
import { z } from 'zod';
import type { MetricExploreQuery } from './explore-query';
import { metricQueryCaption } from './metric-query-caption';

export type MetricSessionEntry = {
  id: string;
  path: string;
  sharePath: string | undefined;
  label: string;
  queryLabel: string;
  pinned: boolean;
  lastUsed?: number | undefined;
};

const sessionLocation = z.object({
  metricSession: z.object({ owner: z.string().min(1), id: z.string().trim().min(1) })
});
export function metricSessionFromLocation(state: unknown) {
  return sessionLocation.safeParse(state).data?.metricSession;
}

function readPlan(encoded: string | null | undefined): MetricPlan | undefined {
  if (!encoded) return undefined;
  try {
    return parseMetricPlan(encoded);
  } catch {
    return undefined;
  }
}

function mirrorsCompactQuery(plan: MetricPlan | undefined, params: URLSearchParams) {
  if (plan?.queries.length !== 1 || plan.formulas.length) return false;
  const { refId, metric, alias, timeShiftSeconds, ...controls } = plan.queries[0]!;
  if (refId !== 'a' || metric !== params.get('query') || alias?.trim() || timeShiftSeconds) return false;
  for (const key of ['metricFilter', 'groupBy', 'aggregation', 'temporalAggregation', 'step'] as const) {
    if ((controls[key] || null) !== params.get(key)) return false;
    delete controls[key];
  }
  // Any remaining plan-only control changes what the query measures.
  return Object.keys(controls).length === 0;
}

export function metricSessionIdentity(path: string) {
  const params = new URLSearchParams(path.split('?')[1]);
  for (const key of ['start', 'end', 'timeZone', 'timeRange', 'windowMode', 'autoRefresh', 'metricView'])
    params.delete(key);
  if (mirrorsCompactQuery(readPlan(params.get('metricPlan')), params)) params.delete('metricPlan');
  return params.toString();
}

export function metricSessionNames(query: MetricExploreQuery) {
  const plan = readPlan(query.metricPlan);
  const queryLabel = metricQueryCaption(query, plan);
  const single = plan?.queries.length === 1 && !plan.formulas.length ? plan.queries[0] : undefined;
  const matcher = plan ? single?.metricFilter : query.metricFilter;
  const label = matcher ? [matcher, single?.metric ?? query.query].filter(Boolean).join(' · ') : queryLabel;
  return { label, queryLabel };
}

type SessionPeriod = 'pinned' | 'recent' | 'pastMonth' | 'undated' | number;

export function groupMetricSessions(entries: MetricSessionEntry[], now: number) {
  const today = new Date(now);
  const startOf = (days: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1).getTime();
  const week = startOf(7);
  const month = startOf(30);
  const buckets = new Map<SessionPeriod, MetricSessionEntry[]>();
  for (const row of entries) {
    const key = visitPeriod(row, week, month);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(row);
    else buckets.set(key, [row]);
  }
  const months = [...buckets.keys()].filter((key): key is number => typeof key === 'number').sort((a, b) => b - a);
  const order: SessionPeriod[] = ['pinned', 'recent', 'pastMonth', ...months, 'undated'];
  return order.flatMap(key => {
    const rows = buckets.get(key);
    return rows ? [{ key, rows }] : [];
  });
}

function visitPeriod(row: MetricSessionEntry, week: number, month: number): SessionPeriod {
  if (row.pinned) return 'pinned';
  if (row.lastUsed === undefined) return 'undated';
  if (row.lastUsed >= week) return 'recent';
  if (row.lastUsed >= month) return 'pastMonth';
  const visit = new Date(row.lastUsed);
  return new Date(visit.getFullYear(), visit.getMonth(), 1).getTime();
}
