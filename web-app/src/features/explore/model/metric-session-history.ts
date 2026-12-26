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
import type { ExactTimeWindow } from '@/shared/query-context';
import { buildExplorePath } from './explore-url-model';
import type { MetricExploreQuery } from './explore-query';
import { parseSavedExploreQuery } from './explore-saved-query-schema';
import { buildExploreSharePath } from './explore-share-link';
import { metricSessionIdentity, metricSessionNames, type MetricSessionEntry } from './metric-session-entry';

export type MetricSession = {
  id: string;
  query: MetricExploreQuery;
  pinned: boolean;
  independent?: boolean | undefined;
  label?: string | undefined;
  alias?: string | undefined;
  lastUsed?: number | undefined;
  window?: ExactTimeWindow | undefined;
};
const limit = 40;

const storedSession = z.object({
  id: z.string().trim().min(1),
  pinned: z.boolean(),
  independent: z.boolean().optional(),
  label: z.string().optional(),
  alias: z.string().trim().optional(),
  query: z.unknown(),
  lastUsed: z.unknown().optional(),
  window: z.unknown().optional()
});

function parseSession(item: unknown): MetricSession | undefined {
  const fields = storedSession.safeParse(item).data;
  if (!fields) return undefined;
  const query = parseSavedExploreQuery(fields.query);
  if (query?.signal !== 'metrics' || !(query.query || query.metricPlan)) return undefined;
  return {
    id: fields.id,
    query,
    pinned: fields.pinned,
    independent: fields.independent === true,
    label: fields.label,
    alias: fields.alias?.slice(0, 255) || undefined,
    lastUsed: visitTime(fields.lastUsed),
    window: readWindow(fields.window)
  };
}

function visitTime(value: unknown) {
  return typeof value === 'number' && Number.isFinite(new Date(value).getTime()) ? value : undefined;
}

function readWindow(value: unknown): ExactTimeWindow | undefined {
  if (typeof value !== 'object' || !value || !('from' in value) || !('to' in value)) return;
  const { from, to } = value;
  if (
    typeof from === 'number' &&
    typeof to === 'number' &&
    Number.isSafeInteger(from) &&
    Number.isSafeInteger(to) &&
    from > 0 &&
    to > from
  )
    return { from, to };
}

export function readMetricSessions(key: string): MetricSession[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const groups = new Map<string, MetricSession>();
    for (const item of (raw as unknown[]).slice(0, limit)) {
      const session = parseSession(item);
      if (!session) continue;
      const newest = groups.get(session.id);
      if (newest) {
        newest.pinned ||= session.pinned;
        newest.label ??= session.label;
        newest.alias ??= session.alias;
      } else groups.set(session.id, session);
    }
    return [...groups.values()];
  } catch {
    return [];
  }
}

export function sessionEntry(entry: MetricSession): MetricSessionEntry {
  const { query } = entry;
  const { label, queryLabel } = metricSessionNames(query);
  const window = readWindow({ from: query.start, to: query.end }) ?? entry.window;
  const sharePath = buildExploreSharePath(
    query,
    window ? 'exact' : 'relative',
    window,
    query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  );
  return {
    id: entry.id,
    path: buildExplorePath(query),
    sharePath,
    label: entry.alias ?? entry.label ?? label,
    queryLabel,
    pinned: entry.pinned,
    lastUsed: entry.lastUsed
  };
}

export function recentFirst(previous: MetricSession[], item: MetricSession, preserveId?: string) {
  const next = [item, ...previous.filter(entry => entry.id !== item.id)];
  if (next.length > limit) {
    const oldest = next.map(entry => !entry.pinned && entry.id !== preserveId).lastIndexOf(true);
    if (oldest < 0) return previous;
    next.splice(oldest, 1);
  }
  return next;
}

export function recordMetricVisit(
  previous: MetricSession[],
  query: MetricExploreQuery,
  options: {
    activeId?: string | undefined;
    create: boolean;
    label?: string | undefined;
    window?: ExactTimeWindow | undefined;
  }
) {
  const entry = options.activeId ? previous.find(item => item.id === options.activeId) : ordinaryVisit(previous, query);
  if (options.activeId && !entry && !options.create) return previous;
  return recentFirst(previous, {
    pinned: false,
    independent: Boolean(options.activeId),
    ...entry,
    id: entry?.id ?? options.activeId ?? crypto.randomUUID(),
    query,
    lastUsed: Date.now(),
    label: options.label ?? entry?.label,
    window: options.window
  });
}

function ordinaryVisit(previous: MetricSession[], query: MetricExploreQuery) {
  const identity = metricSessionIdentity(buildExplorePath(query));
  return previous.find(item => !item.independent && metricSessionIdentity(buildExplorePath(item.query)) === identity);
}
