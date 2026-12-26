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

import type { MetricQueryRow, MetricSourceResult } from '@/platform/perses';
import { automaticWeightedPrefix } from '@/shared/query-context/metric-type-modifier';
import { executedGraphRead, matchesGraphScope, scalarRead, type GraphReadScope } from './metric-graph-read';

export function derivedSourceWindow(
  source: MetricSourceResult,
  scope: GraphReadScope,
  offset: number,
  step: number,
  row?: MetricQueryRow
) {
  const name = row ? row.metric : scope.query.query;
  if (!name) return undefined;
  const read = executedGraphRead(source, scope, offset, { query: name.trim() });
  if (
    read?.datasource !== 'Greptime-promql' ||
    read.params.source === 'self' ||
    read.params.limit !== undefined ||
    !['raw', automaticWeightedPrefix + 'raw'].includes(read.params.temporalAggregation ?? 'raw') ||
    !matchesGraphScope(read.params, scope.query)
  )
    return undefined;
  return scalarRead(source.series, { ...read.params, temporalAggregation: 'raw', step: String(step) }, offset);
}
