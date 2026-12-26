/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { mergeMetricWindows, parseMetricPlan, prepareMetricComparisons, shiftedMetricWindow } from '@/platform/perses';
import type { ExactTimeWindow } from '@/shared/query-context';
import { isMetricQueryName } from './explore-field-contract';
import { buildExplorePath, normalizeExploreReturnTo } from './explore-url-model';
import { observedTraceWindow, validInvestigationWindow } from './explore-observed-window';
import type { MetricExploreQuery } from './explore-query';

export type MetricExemplar = {
  sampleTimeUnixNano: string;
  timeUnixNano: string;
  value: string;
  unit: string;
  labels: Record<string, string>;
  labelsTruncated?: boolean | undefined;
  traceId: string | null;
  spanId: string | null;
};

export function metricExemplarSources(query: MetricExploreQuery, window: ExactTimeWindow) {
  if (!query.metricPlan) {
    return query.query && isMetricQueryName(query.query) ? [{ refId: '', query, window }] : [];
  }
  try {
    const { sourceBatches, regions } = prepareMetricComparisons(parseMetricPlan(query.metricPlan), window);
    return sourceBatches.flatMap(batch => {
      const row = batch[0]!;
      if (!isMetricQueryName(row.metric)) return [];
      const whole: ExactTimeWindow[] = [],
        partial: ExactTimeWindow[] = [];
      for (const variant of batch) {
        for (const range of mergeMetricWindows(regions.get(variant.refId) ?? [window])) {
          const shifted = shiftedMetricWindow(range, variant.timeShiftSeconds);
          if (shifted) (range.from === window.from && range.to === window.to ? whole : partial).push(shifted);
        }
      }
      const historical = mergeMetricWindows(partial).filter(
        range => !whole.some(full => range.from >= full.from && range.to <= full.to)
      );
      return [...whole, ...historical].map(range => ({
        refId: row.refId,
        query: { ...query, query: row.metric, metricFilter: row.metricFilter, metricPlan: undefined },
        window: range
      }));
    });
  } catch {
    return [];
  }
}

export function metricExemplarPath(
  query: MetricExploreQuery,
  display: ExactTimeWindow,
  source: ExactTimeWindow,
  exemplar: Pick<MetricExemplar, 'traceId' | 'spanId' | 'timeUnixNano'>
) {
  if (!exemplar.traceId) return undefined;
  const returnTo = normalizeExploreReturnTo(
    buildExplorePath({
      ...query,
      start: display.from,
      end: display.to,
      windowMode: undefined,
      autoRefreshMs: undefined,
      returnTo: undefined
    })
  );
  if (!returnTo) return undefined;
  const at = Number(BigInt(exemplar.timeUnixNano) / 1_000_000n);
  // Source intervals can be shifted, and collection often happens after the sampled span finishes.
  const target =
    at >= source.from && at < source.to
      ? source
      : at === source.to && validInvestigationWindow(source.from, source.to + 1)
        ? { from: source.from, to: source.to + 1 }
        : observedTraceWindow(at, at);
  return buildExplorePath({
    signal: 'traces',
    timeRange: query.timeRange,
    source: query.source,
    traceId: exemplar.traceId,
    spanId: exemplar.spanId ?? undefined,
    start: target.from,
    end: target.to,
    timeZone: query.timeZone ?? 'UTC',
    returnTo
  });
}
