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
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricExploreQuery } from './explore-query';
import { parseSavedExploreQuery } from './explore-saved-query-schema';
import { buildExploreSharePath } from './explore-share-link';
import { parseExploreQuery } from './explore-url-model';

export type IncidentMetricQuery = MetricExploreQuery & { start: number; end: number; timeZone: string };

export function parseIncidentMetricQuery(input: unknown): IncidentMetricQuery | undefined {
  const parsed = parseSavedExploreQuery(input);
  if (
    parsed?.signal !== 'metrics' ||
    !(parsed.query || parsed.metricPlan) ||
    parsed.start == null ||
    parsed.end == null ||
    !parsed.timeZone
  )
    return undefined;
  const fields = Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined));
  return {
    ...fields,
    signal: 'metrics',
    timeRange: parsed.timeRange,
    start: parsed.start,
    end: parsed.end,
    timeZone: parsed.timeZone
  };
}

export function captureIncidentMetricQuery(
  query: MetricExploreQuery,
  window: ExactTimeWindow | undefined
): IncidentMetricQuery | undefined {
  const zone = query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const path = buildExploreSharePath(query, 'exact', window, zone);
  if (!path) return undefined;
  const applied = parseExploreQuery(new URLSearchParams(path.slice(path.indexOf('?') + 1)));
  return parseIncidentMetricQuery(
    Object.fromEntries(Object.entries(applied).filter(([, value]) => value !== undefined))
  );
}
