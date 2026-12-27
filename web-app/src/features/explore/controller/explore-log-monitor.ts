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

import { DEFAULT_LOG_ANALYSIS, parseLogAnalysis, type LogAnalysisState } from '@/platform/perses';
import { LOG_MONITOR_EXPRESSION_LIMIT, type LogMonitorCondition } from '@/shared/navigation/log-monitor-draft';
import type { ExactTimeWindow } from '@/shared/query-context';
import { buildSignalApiPath } from '../api/explore-signal-paths';
import type { LogExploreQuery } from '../model/explore-query';

function unsupportedQuery(query: LogExploreQuery) {
  if (query.source !== undefined && query.source !== 'external') return 'source' as const;
  if (query.live || query.logRecordUid) return 'history' as const;
  const derived = [
    query.logTransactions,
    query.logCalculated,
    query.logCalculatedV2,
    query.logSubquery,
    query.logReferenceJoin
  ];
  if (derived.some(value => value !== undefined) || (query.logAggregation && query.logAggregation !== 'fields'))
    return 'derived' as const;
  return undefined;
}

function unsupportedAnalysis(analysis: LogAnalysisState) {
  const functions = [
    analysis.querySet,
    analysis.comparison,
    analysis.transform,
    analysis.additionalMeasures,
    analysis.intervalMs
  ];
  if (functions.some(value => value !== undefined) || analysis.representation === 'timeseries')
    return 'series' as const;
  if (
    analysis.field ||
    analysis.grouping ||
    analysis.minCount !== 1 ||
    analysis.measure?.field.startsWith('calculated:')
  )
    return 'groups' as const;
  return undefined;
}

export function logMonitorPlan(query: LogExploreQuery, window?: ExactTimeWindow) {
  const mode = unsupportedQuery(query);
  if (mode) return mode;
  try {
    const selected = query.logAnalysis ? parseLogAnalysis(query.logAnalysis) : DEFAULT_LOG_ANALYSIS;
    // The list keeps the previous chart settings for navigation but displays matching records.
    const analysis = selected.representation === 'logs' ? DEFAULT_LOG_ANALYSIS : selected;
    const shape = unsupportedAnalysis(analysis);
    if (shape) return shape;
    if (!window) return 'pending' as const;
    const windowMs = window.to - window.from;
    if (!Number.isSafeInteger(windowMs) || windowMs <= 0 || windowMs > 86_400_000) return 'window' as const;
    const params = new URLSearchParams(buildSignalApiPath(query, window.to).split('?')[1]);
    for (const key of ['start', 'end', 'sort', 'logSort', 'pageIndex', 'pageSize', 'source']) params.delete(key);
    const plan: LogMonitorCondition = {
      version: 1,
      input: Object.fromEntries(params),
      windowMs,
      measure: analysis.measure,
      comparator: '>',
      threshold: 0
    };
    return JSON.stringify(plan).length <= LOG_MONITOR_EXPRESSION_LIMIT ? plan : ('length' as const);
  } catch {
    return 'invalid' as const;
  }
}
