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

import {
  selectionLimit,
  selectionMode,
  type MetricWindowSelection
} from '@/shared/query-context/metric-outlier-function';
import type { MetricFormulaResult, MetricSourceResult } from './metric-composition';
import { metricLabelIdentity, metricNumber } from './metric-series';
import type { MetricEvaluationPlan } from './metric-comparison-plan';
import type { MetricQueryRow } from './metric-plan';

type SelectionLoader = (
  row: MetricQueryRow,
  observations?: boolean,
  selection?: MetricWindowSelection
) => Promise<MetricSourceResult>;

export async function loadMetricSelections(
  plan: MetricEvaluationPlan,
  row: MetricQueryRow,
  load: SelectionLoader,
  signal?: AbortSignal
) {
  const results = new Map<string, MetricSourceResult>();
  const reads = new Map<string, MetricSourceResult>();
  for (const formula of plan.formulas) {
    const ast = formula.ast;
    if (
      (ast?.kind !== 'rank' && ast?.kind !== 'outliers') ||
      ast.operand.kind !== 'ref' ||
      ast.operand.name !== row.refId
    )
      continue;
    signal?.throwIfAborted();
    const selection = ast.kind === 'rank' ? ast.rank : ast.outliers;
    const key = JSON.stringify(selection);
    const source = reads.get(key) ?? (await load(row, false, selection));
    reads.set(key, source);
    results.set(formula.id, source);
  }
  return results;
}

export function selectedFormula(
  id: string,
  expression: string,
  selection: MetricWindowSelection,
  source?: MetricSourceResult
): MetricFormulaResult {
  const valid =
    source &&
    source.state === (source.series.length ? 'ready' : 'empty') &&
    source.provenance?.queryMode === selectionMode(selection) &&
    ['Greptime-promql', 'greptime-sql'].includes(source.provenance.datasource ?? '') &&
    source.series.length <= selectionLimit(selection) &&
    source.series.every(s => !s.histograms && s.points.some(point => metricNumber(point[1]) !== undefined)) &&
    new Set(source.series.map(metricLabelIdentity)).size === source.series.length;
  if (!valid) return { id, expression, state: 'unavailable', reason: 'population', series: [] };
  return {
    id,
    expression,
    state: source.state === 'ready' ? 'ready' : 'empty',
    series: source.series.map(s => ({
      ...s,
      name: id,
      refId: id,
      key: id + '-' + metricLabelIdentity(s)
    }))
  };
}
