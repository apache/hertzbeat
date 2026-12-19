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

import type { AnomalyBand } from '@/shared/query-context/metric-anomaly-function';
import type { HistogramSamples } from './native-histogram';

export type MetricSeries = {
  anomalyBand?: AnomalyBand;
  forecastBand?: import('@/shared/query-context/metric-forecast-function').ForecastBand;
  sampleOrigins?: import('@/shared/metric-sample-origin').SampleOrigins | undefined;
  streamId?: string | undefined;
  bucketEdges?: number[] | undefined;
  histograms?: HistogramSamples | undefined;
  histogramUnit?: string | undefined;
  refId?: string;
  alias?: string;
  allowsGaps?: boolean;
  key: string;
  name: string;
  unit?: string | undefined;
  sampleSemantics?: 'cumulative' | 'increase' | 'rate' | 'delta' | undefined;
  labels: Record<string, string>;
  points: unknown[][];
};

export type MetricPoint = { timestamp: number; value: number };

export type MetricResultState =
  | { kind: 'selection_required' }
  | { kind: 'error'; message?: string }
  | { kind: 'contract_error' }
  | { kind: 'invalid_query' }
  | { kind: 'storage_unavailable' }
  | { kind: 'missing_context' }
  | { kind: 'unsupported_query' }
  | { kind: 'empty' }
  | { kind: 'ready'; series: MetricSeries[] };

export function metricPoints(series: MetricSeries): MetricPoint[] {
  return series.points.flatMap(point => {
    if (!Array.isArray(point)) return [];
    const timestamp = metricNumber(point[0]);
    const value = metricNumber(point[1]);
    return timestamp != null && value != null ? [{ timestamp, value }] : [];
  });
}

export function metricNumber(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function metricLabelIdentity(series: MetricSeries) {
  return JSON.stringify(
    Object.entries(series.labels)
      .filter(([key]) => key !== '__name__')
      .sort(([a], [b]) => a.localeCompare(b))
  );
}

export function commonBucketEdges(inputs: Array<MetricSeries | undefined>) {
  const calendars = inputs.flatMap(input => (input?.bucketEdges ? [input.bucketEdges] : []));
  const edges = calendars[0];
  if (!edges || calendars.some(other => other.length !== edges.length || other.some((edge, i) => edge !== edges[i])))
    return undefined;
  return edges;
}
