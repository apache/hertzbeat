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

import type { MetricQueryRow } from './metric-plan';
import type { RollupLayer } from './metric-rollup-plan';
import { binary64Units, metricSampleTotal, roundedBinary64 } from './metric-sample-total';
import { metricNumber, type MetricSeries } from './metric-series';

function reduceSamples(samples: number[], aggregation: string) {
  if (!samples.length) return null;
  if (aggregation === 'count') return samples.length;
  if (aggregation === 'min') return samples.reduce((lowest, value) => Math.min(lowest, value));
  if (aggregation === 'max') return samples.reduce((highest, value) => Math.max(highest, value));
  if (aggregation.startsWith('p')) return percentile(samples, Number(aggregation.slice(1)));
  if (aggregation === 'stddev') return standardDeviation(samples);
  if (aggregation === 'sum' || aggregation === 'avg') return metricSampleTotal(samples, aggregation === 'avg');
  return null;
}

function percentile(samples: number[], percent: number) {
  samples.sort((a, b) => a - b);
  // The rollup grammar permits hundredths of a percent. Keep the interpolation weight exact.
  const position = Math.round(percent * 100) * (samples.length - 1);
  const index = Math.floor(position / 10_000);
  const weight = BigInt(position % 10_000);
  const lower = samples[index]!;
  if (weight === 0n) return lower;
  const upper = samples[index + 1]!;
  return roundedBinary64(binary64Units(lower) * (10_000n - weight) + binary64Units(upper) * weight, 10_000n);
}

function standardDeviation(samples: number[]) {
  const min = samples.reduce((a, b) => Math.min(a, b));
  const max = samples.reduce((a, b) => Math.max(a, b));
  if (min === max) return 0;
  // Center before scaling so adjacent readings keep their spread and opposite extremes remain finite.
  const center = min / 2 + max / 2;
  const scale = Math.max(max - center, center - min);
  const offsets = samples.map(value => (value - center) / scale);
  const mean = offsets.reduce((sum, value) => sum + value, 0) / offsets.length;
  const variance = offsets.reduce((sum, value) => sum + (value - mean) ** 2, 0) / offsets.length;
  const deviation = Math.min(1, Math.sqrt(variance)) * scale;
  return deviation === 0 ? null : deviation;
}

function groupedLabels(labels: MetricSeries['labels'], keys?: string[]) {
  return Object.fromEntries(
    Object.entries(labels)
      .filter(([k]) => k !== '__name__' && (!keys || keys.includes(k)))
      .sort(([a], [b]) => a.localeCompare(b))
  );
}

function addBucketSample(buckets: Map<number, number[]>, point: unknown[], width: number, offset: number) {
  const time = metricNumber(point[0]);
  if (time === undefined) return;
  const bucket = width ? Math.floor((time - offset) / width) * width + offset : time;
  const values = buckets.get(bucket) ?? [];
  const value = metricNumber(point[1]);
  if (value !== undefined) values.push(value);
  buckets.set(bucket, values);
}

function reduceLayer(series: MetricSeries[], aggregation: string, layer?: RollupLayer, offset = 0) {
  const width = layer?.kind === 'time' ? layer.intervalSeconds * 1000 : 0;
  const groups = new Map<string, { sample: MetricSeries; buckets: Map<number, number[]> }>();
  const keys = layer?.kind === 'space' ? layer.groupBy.split(',').map(key => key.trim()) : undefined;
  for (const item of series) {
    const labels = groupedLabels(item.labels, keys);
    const key = JSON.stringify(labels);
    const group = groups.get(key) ?? { sample: { ...item, key, labels }, buckets: new Map<number, number[]>() };
    groups.set(key, group);
    for (const point of item.points) addBucketSample(group.buckets, point, width, offset);
  }
  return [...groups.values()].map(({ sample, buckets }) => ({
    ...sample,
    unit: aggregation === 'count' ? '1' : sample.unit,
    points: [...buckets]
      .sort(([a], [b]) => a - b)
      .map(([time, values]) => {
        const result = reduceSamples(values, aggregation);
        return [time, Number.isFinite(result) ? result : null];
      })
  }));
}

// Each physical stream has already undergone the authored first time aggregation in the native reader.
export function groupRateSeries(series: MetricSeries[], row: MetricQueryRow) {
  let result = reduceLayer(series, row.aggregation?.trim().toLowerCase() || 'sum');
  for (const layer of row.rollupPlan?.layers ?? [])
    result = reduceLayer(result, layer.aggregation, layer, (row.timeShiftSeconds ?? 0) * 1000);
  return result;
}
