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

import type { MetricSourceResult } from './metric-composition';
import { withRequestedTags } from './metric-group-functions';
import { metricOutputStep, type MetricQueryRow } from './metric-plan';
import { needsObservation } from './metric-rate-control';
import { groupRateSeries } from './metric-rate-grouping';
import { metricLabelIdentity } from './metric-series';

type HistoryMode = 'rollup' | 'observations' | 'weighted';

function readable(input?: MetricSourceResult): input is MetricSourceResult {
  return input?.state === 'ready' || input?.state === 'empty';
}

function sourceInterval(row: MetricQueryRow) {
  const plan = row.rollupPlan;
  if (row.interpolation || plan?.mode === 'moving') return null;
  if (plan?.mode === 'calendar') {
    if (plan.timeZone !== 'UTC' || plan.unit === 'month') return null;
    return (plan.unit === 'week' ? 7 : 1) * 86_400_000;
  }
  return Number(metricOutputStep(row)) * 1000 || undefined;
}

function historyGroupBy(row: MetricQueryRow) {
  let groupBy = row.groupBy;
  for (const layer of row.rollupPlan?.layers ?? []) {
    if (layer.kind === 'space') groupBy = layer.groupBy;
  }
  return groupBy;
}

export function measuredHistorySeries(row: MetricQueryRow, input: MetricSourceResult, mode: HistoryMode) {
  if (!readable(input)) return undefined;
  if (input.state === 'empty' && !input.series.length) return [];
  const provenance = input.provenance;
  if (
    provenance?.datasource !== 'greptime-sql' ||
    provenance.queryMode !== mode ||
    input.series.some(s => s.histograms)
  )
    return undefined;
  const groupBy = historyGroupBy(row);
  const tagged = groupBy ? withRequestedTags(input.series, groupBy) : input.series;
  const series = mode === 'observations' ? groupRateSeries(tagged, row) : tagged;
  return new Set(series.map(metricLabelIdentity)).size === series.length ? series : undefined;
}

export function measuredMetricHistory(row: MetricQueryRow, source?: MetricSourceResult, observed?: MetricSourceResult) {
  const step = sourceInterval(row);
  if (!readable(source) || step === null) return;
  let input = source;
  let mode: HistoryMode = 'rollup';
  if (source.provenance?.queryMode === 'weighted') {
    mode = 'weighted';
  } else if (needsObservation('grouped', row)) {
    if (!readable(observed)) return;
    input = observed;
    mode = 'observations';
  }
  const series = measuredHistorySeries(row, input, mode);
  return series && { series, mode, fixed: mode === 'observations' ? undefined : step };
}
