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

import { z } from 'zod';
import { rankedTimeControl, type MetricRank } from './metric-rank-function';

export const metricOutlierSchema = z
  .object({
    algorithm: z.enum(['mad', 'dbscan', 'scaledmad', 'scaleddbscan']),
    tolerance: z.number().finite().positive(),
    percentage: z.number().finite().min(0).max(100).optional()
  })
  .strict()
  .refine(value => value.algorithm.endsWith('mad') === (value.percentage !== undefined));
export type MetricOutliers = z.infer<typeof metricOutlierSchema>;
export type MetricWindowSelection = MetricRank | MetricOutliers;

const number = String.raw`(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?`;
const call = new RegExp(
  String.raw`^outliers\s*\(\s*([a-z])\s*,\s*(['"])([a-zA-Z]+)\2\s*,\s*(${number})\s*(?:,\s*(${number})\s*)?\)$`,
  'u'
);

export function parseMetricOutliers(expression: string) {
  const match = call.exec(expression.trim());
  if (!match) return undefined;
  const params = metricOutlierSchema.safeParse({
    algorithm: match[3]!.toLowerCase(),
    tolerance: Number(match[4]),
    ...(match[5] !== undefined && { percentage: Number(match[5]) })
  });
  return params.success ? { source: match[1]!, outliers: params.data } : undefined;
}

export function selectionMode(selection: MetricWindowSelection) {
  return 'algorithm' in selection ? 'outliers' : 'rank';
}

export const metricPopulationGroupLimit = 512;

export function selectionLimit(selection: MetricWindowSelection) {
  return 'algorithm' in selection ? metricPopulationGroupLimit : selection.limit;
}

export function selectionFields(selection?: MetricWindowSelection) {
  if (!selection) return {};
  return 'algorithm' in selection ? { seriesOutliers: selection } : { seriesRank: selection };
}

export function selectionTimeControl(selection: MetricWindowSelection | undefined, temporal?: string) {
  if (!selection || !('algorithm' in selection)) return rankedTimeControl(selection, temporal);
  return [
    'outliers_v1',
    selection.algorithm,
    selection.tolerance,
    selection.percentage ?? 'none',
    temporal ?? 'raw'
  ].join(':');
}
