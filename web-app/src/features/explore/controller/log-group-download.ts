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

import { loadLogAnalysis, type LogAnalysisResult, type LogAnalysisState } from '@/platform/perses';
import type { LogExploreQuery, ExploreQuery } from '../model/explore-query';
import { buildLogAnalysisPath } from '../api/explore-log-analysis-api';
import { loadLogTransactions } from '../api/explore-log-transactions-api';
import { LogExportError } from '../model/explore-log-export';
import { completeLogGroups, type LoadAllLogGroups } from '../model/explore-log-group-export';
import type { LogTransactionsView } from '../model/explore-log-transactions-view';
import type { LogTransactionsResult } from '../model/explore-log-transactions-result';
import { MAX_RANKED_TRANSACTIONS } from '../api/explore-log-transactions-schema';

const MAX_GROUPS = 100;
export async function allLogTransactions(load: LogTransactionsView, data: LogTransactionsResult, signal: AbortSignal) {
  if (data.transactionCount > MAX_RANKED_TRANSACTIONS || !load.config || !load.window)
    throw new LogExportError('limit');
  const url = new URL(load.owner, 'http://local');
  url.searchParams.set('transactionLimit', String(MAX_RANKED_TRANSACTIONS));
  const result = await loadLogTransactions(
    url.pathname + url.search,
    load.window,
    { ...load.config, limit: MAX_RANKED_TRANSACTIONS },
    signal
  );
  if (
    result.truncated ||
    result.transactionCount !== data.transactionCount ||
    result.seedLogCount !== data.seedLogCount ||
    result.relatedLogCount !== data.relatedLogCount ||
    JSON.stringify(result.items.slice(0, data.items.length)) !== JSON.stringify(data.items)
  )
    throw new LogExportError('changed');
  return result;
}

export function groupExportLoader(query: ExploreQuery, analysis: LogAnalysisState): LoadAllLogGroups | undefined {
  return query.signal === 'logs' ? (data, signal) => allLogGroups(query, analysis, data, signal) : undefined;
}
async function allLogGroups(
  query: LogExploreQuery,
  analysis: LogAnalysisState,
  data: LogAnalysisResult,
  signal: AbortSignal
) {
  if ((analysis.grouping?.dimensions.length ?? 0) > 1) throw new LogExportError('bounded');
  if (data.limit === MAX_GROUPS) throw new LogExportError('limit');
  const wider = {
    ...analysis,
    limit: MAX_GROUPS,
    ...(analysis.grouping
      ? {
          grouping: {
            ...analysis.grouping,
            dimensions: analysis.grouping.dimensions.map(d => ({ ...d, limit: MAX_GROUPS }))
          }
        }
      : {})
  };
  const window = { from: data.window.start, to: data.window.end };
  const result = await loadLogAnalysis(buildLogAnalysisPath(query, window, wider), window, wider, signal);
  if (
    result.matchingTotal !== data.matchingTotal ||
    JSON.stringify(result.groups.slice(0, data.groups.length)) !== JSON.stringify(data.groups)
  )
    throw new LogExportError('changed');
  if (result.truncated) throw new LogExportError('limit');
  if (!completeLogGroups(result)) throw new LogExportError('bounded');
  return result;
}
