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

import type { MetricQueryRow, MetricSeries, MetricSourceResult } from '@/platform/perses';
import { automaticWeightedPrefix, weightedPrefix } from '@/shared/query-context/metric-type-modifier';
import type { IncidentRead } from './explore-signal-contract';
import {
  appliedRowParameters,
  executedGraphRead,
  matchesGraphScope,
  scalarRead,
  type GraphReadScope
} from './metric-graph-read';

export function graphWeighting(control?: string) {
  if (control?.startsWith(automaticWeightedPrefix)) return automaticWeightedPrefix;
  if (control?.startsWith(weightedPrefix)) return weightedPrefix;
}

export function weightedSourceWindow(
  source: MetricSourceResult,
  scope: GraphReadScope,
  offset: number,
  step: number,
  control: string,
  row?: MetricQueryRow
) {
  const expected = row ? appliedRowParameters(row, control) : { temporalAggregation: control };
  if (!expected) return undefined;
  const read = executedGraphRead(source, scope, offset, expected);
  if (!read || !matchesGraphScope(read.params, scope.query)) return undefined;
  return weightedWindow(read, source.series, offset, step, control);
}

export function weightedWindow(
  read: IncidentRead,
  series: MetricSeries[],
  offset: number,
  step: number,
  control: string
) {
  const prefix = graphWeighting(control);
  if (
    !prefix ||
    read.params.source === 'self' ||
    read.params.temporalAggregation !== control ||
    read.params.limit !== undefined
  )
    return undefined;
  const fixed = control.slice(prefix.length).startsWith('rollup_v2:');
  const automatic = prefix === automaticWeightedPrefix;
  if (!matchesWeightedResult(read, control, automatic, fixed)) return undefined;
  const native = scalarRead(series, fixed ? read.params : { ...read.params, step: String(step) }, offset);
  if (!native || !automatic || fixed) return native;
  // A moving window can change the gauge's cadence evidence and select the other named Greptime reader.
  return { ...native, alternateProvider: read.datasource === 'greptime-sql' ? 'Greptime-promql' : 'greptime-sql' };
}

function matchesWeightedResult(read: IncidentRead, control: string, automatic: boolean, fixed: boolean) {
  if (read.queryMode === 'weighted') return read.datasource === 'greptime-sql' && read.query === control;
  if (!automatic) return false;
  if (fixed) return read.queryMode === 'rollup' && read.datasource === 'greptime-sql';
  return read.queryMode === 'promql' && read.datasource === 'Greptime-promql';
}
