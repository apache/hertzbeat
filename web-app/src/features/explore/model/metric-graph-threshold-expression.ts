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

import { PERIODIC_METRIC_EXPRESSION_LIMIT } from '@/shared/navigation/metric-alert-draft';
import { finiteMetricVector } from './metric-alert-formula';
import {
  appliedDistributionPercentile,
  isWindowPercentile,
  validDistributionWindow,
  type GraphDistribution,
  type WindowPercentile
} from './metric-graph-distribution';
import type { GraphWindowRead } from './metric-graph-read';
import { validThresholdSeconds } from './metric-graph-threshold-window';

export type GraphAlertOutput = {
  id: string;
  source?: 'self';
  windowRead?: GraphWindowRead | undefined;
  histogramCount?: boolean;
  distribution?: GraphDistribution | undefined;
  name: string;
  step: number;
  provider: string | undefined;
  expression: string | undefined;
  unit: string | undefined;
};
const graphAlertReducers = ['avg', 'min', 'max', 'sum'] as const;
export const graphAlertComparisons = ['>', '>=', '<', '<=', '==', '!='] as const;
export type GraphAlertReducer = (typeof graphAlertReducers)[number] | WindowPercentile;

function reducersFor(output?: GraphAlertOutput): GraphAlertReducer[] {
  if (!output) return [];
  if (output.windowRead?.countRatioDenominator) return ['sum'];
  const ordinary = output.expression || output.windowRead ? graphAlertReducers : [];
  return [...ordinary, ...(output.distribution?.choices ?? [])];
}

export function graphReducerSelection(output: GraphAlertOutput | undefined, override?: GraphAlertReducer) {
  const choices = reducersFor(output);
  const preferred = appliedDistributionPercentile(output?.distribution) ?? choices[0] ?? 'avg';
  return { choices, reducer: override && choices.includes(override) ? override : preferred };
}

type Comparison = (typeof graphAlertComparisons)[number];
function bounded(expression: string) {
  return expression.length <= PERIODIC_METRIC_EXPRESSION_LIMIT ? expression : undefined;
}

function windowExpression(
  read: GraphWindowRead,
  reducer: string,
  windowSeconds: number,
  comparator: Comparison,
  threshold: number
) {
  return bounded(JSON.stringify({ version: 1, ...read, windowSeconds, reducer, comparator, threshold }));
}

function percentileRead(source: GraphDistribution | undefined, percentile: WindowPercentile, seconds: number) {
  if (!source?.choices.includes(percentile) || !validDistributionWindow(seconds)) return undefined;
  return { ...source.read, input: { ...source.read.input, aggregation: 'histogram_' + percentile } };
}

export function graphThresholdExpression(
  output: GraphAlertOutput,
  reducer: GraphAlertReducer,
  seconds: number,
  comparator: Comparison,
  threshold: number | null
) {
  if (threshold === null || !Number.isFinite(threshold)) return undefined;
  if (isWindowPercentile(reducer)) {
    const read = percentileRead(output.distribution, reducer, seconds);
    return read && windowExpression(read, 'percentile', seconds, comparator, threshold);
  }
  if (!validThresholdSeconds(output, seconds) || (output.windowRead?.countRatioDenominator && reducer !== 'sum'))
    return undefined;
  if (output.windowRead) return windowExpression(output.windowRead, reducer, seconds, comparator, threshold);
  if (!output.expression) return undefined;
  const values = finiteMetricVector(output.expression);
  // Encode apostrophes in the double-quoted PromQL selector before wrapping it for the periodic rule.
  const query = `${reducer}_over_time(${values}[${seconds}s:${output.step}s])`.replaceAll("'", '\\x27');
  return bounded(`promql('${query}') ${comparator} ${threshold}`);
}
