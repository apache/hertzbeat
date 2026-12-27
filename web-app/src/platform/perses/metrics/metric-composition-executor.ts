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

import { loadMetricAnomalies } from './metric-anomaly';
import { loadMetricSelections } from './metric-window-rank';
import type { MetricWindowSelection } from '@/shared/query-context/metric-outlier-function';
import { metricTemporalControl, validateMetricPlan, type MetricPlan, type MetricQueryRow } from './metric-plan';
import { observationReferences, observationControl } from './metric-rate-control';
import { evaluateMetricComposition } from './metric-evaluation';
import { prepareMetricComparisons } from './metric-comparison-plan';
import { materializeCalendarInputs } from './metric-calendar-evaluation';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricComposition, MetricSourceResult } from './metric-composition';

function requireObservations(source: MetricSourceResult): MetricSourceResult {
  if (source.state !== 'ready' || !source.series.length) return source;
  if (source.provenance?.datasource === 'greptime-sql' && source.provenance.queryMode === 'observations') return source;
  return { refId: source.refId, state: 'contract_error', series: [] };
}

function requireInterpolation(source: MetricSourceResult): MetricSourceResult {
  if (source.state !== 'ready' && source.state !== 'empty') return source;
  const certified = source.provenance?.datasource === 'greptime-sql' && source.provenance.queryMode === 'interpolation';
  const complete =
    source.state === 'empty' ? !source.series.length : source.series.length > 0 && source.series.every(hasOrigins);
  return certified && complete ? source : { refId: source.refId, state: 'contract_error', series: [] };
}

function hasOrigins(series: MetricSourceResult['series'][number]) {
  const origins = series.sampleOrigins;
  return (
    !!origins &&
    !series.histograms &&
    Object.keys(origins).length > 0 &&
    series.points.every(([time, value]) => value === null || !!origins[Number(time)])
  );
}

function sourceResult(row: MetricQueryRow, read: MetricSourceResult): MetricSourceResult {
  if (row.interpolation) return requireInterpolation(read);
  if (!row.typeModifier || !['ready', 'empty'].includes(read.state)) return read;
  const { datasource, queryMode, query } = read.provenance ?? {};
  const weighted = row.typeModifier === 'weighted';
  return queryMode === (weighted ? 'weighted' : 'type-modifier') &&
    query === metricTemporalControl(row) &&
    (datasource === 'greptime-sql' || (!weighted && datasource === 'Greptime-promql'))
    ? read
    : { refId: row.refId, state: 'contract_error', series: [] };
}

export async function executeMetricComposition(
  plan: MetricPlan,
  load: (
    row: MetricQueryRow,
    observations?: boolean,
    selection?: MetricWindowSelection,
    earlier?: ExactTimeWindow
  ) => Promise<MetricSourceResult>,
  signal?: AbortSignal,
  window?: ExactTimeWindow
): Promise<MetricComposition> {
  if (validateMetricPlan(plan).length) throw new Error('Invalid metric composition');
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  const expanded = prepareMetricComparisons(plan, window);
  const needed = observationReferences(expanded, expanded.calendars);
  // Historical variants and observation reads share their authored row's concurrency slot.
  const batches = await Promise.all(
    expanded.sourceBatches.map(async rows => {
      const batch = [];
      for (const row of rows) {
        signal?.throwIfAborted();
        const source = sourceResult(row, await load(row));
        signal?.throwIfAborted();
        const observation =
          needed.has(row.refId) && observationControl(row) ? requireObservations(await load(row, true)) : undefined;
        const selections = await loadMetricSelections(expanded, row, load, signal);
        const anomalies = await loadMetricAnomalies(
          expanded,
          row,
          source,
          observation,
          (range, physical) => load(row, physical, undefined, range),
          signal
        );
        batch.push({ source, observation, selections, anomalies });
      }
      return batch;
    })
  );
  const loaded = batches.flat();
  const sources = loaded.map(row => row.source);
  const observations = loaded.flatMap(row => (row.observation ? [row.observation] : []));
  signal?.throwIfAborted();
  materializeCalendarInputs(expanded, sources, observations, needed);
  return {
    plan,
    sources: batches.map(batch => batch[0]!.source),
    formulas: evaluateMetricComposition(
      expanded,
      sources,
      observations,
      new Map(loaded.flatMap(row => [...row.selections])),
      new Map(loaded.flatMap(row => [...row.anomalies]))
    )
  };
}
