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

import type { HertzBeatQueryFailure } from '../datasource/hertzbeat-query-contract';
import type { MetricSeries, MetricResultState } from './metric-series';
import type { MetricPlan } from './metric-plan';
import type { ExactTimeWindow } from '@/shared/query-context';

export type MetricSourceResult = {
  refId: string;
  state: MetricResultState['kind'];
  failure?: HertzBeatQueryFailure;
  series: MetricSeries[];
  missingWindows?: ExactTimeWindow[];
  provenance?: {
    datasource: string | null;
    queryMode: string | null;
    query?: string | null;
    equivalentMetrics?: string[];
    referenceTable?: { name: string; revision: string } | undefined;
  };
};
export function missingMetricSample(source: MetricSourceResult | undefined, time: number) {
  return (
    source?.provenance?.datasource === 'greptime-sql' ||
    source?.provenance?.queryMode === 'formula' ||
    source?.missingWindows?.some(window => time >= window.from && time <= window.to)
  );
}
export type MetricFormulaResult = {
  id: string;
  expression: string;
  state: 'ready' | 'empty' | 'unavailable';
  reason?: 'source' | 'grouping' | 'labels' | 'unit' | 'samples' | 'bucket' | 'population' | 'history' | 'precision';
  series: MetricSeries[];
};
export type MetricComposition = {
  plan: MetricPlan;
  sources: MetricSourceResult[];
  formulas: MetricFormulaResult[];
};
function metricAliases(plan: MetricPlan) {
  return new Map([
    ...plan.queries.map(row => [row.refId, row.alias?.trim()] as const),
    ...plan.formulas.map(row => [row.id, row.alias?.trim()] as const)
  ]);
}

export function metricOutputLabels(plan: MetricPlan) {
  return new Map([...metricAliases(plan)].map(([ref, alias]) => [ref, alias ? [ref, alias].join(' · ') : ref]));
}

export function compositionSeries(composition: MetricComposition) {
  const aliases = metricAliases(composition.plan);
  return [...composition.sources, ...composition.formulas].flatMap(result => {
    const alias = aliases.get('refId' in result ? result.refId : result.id);
    const weighted = 'refId' in result && result.provenance?.queryMode === 'weighted';
    if (!weighted && !alias) return result.series;
    return result.series.map(series => ({
      ...series,
      ...(alias && { alias: [alias, series.forecastBand ?? series.anomalyBand?.edge].filter(Boolean).join('.') }),
      ...(weighted && { name: series.name + '.weighted()', alias: (alias ?? series.name) + '.weighted()' })
    }));
  });
}
