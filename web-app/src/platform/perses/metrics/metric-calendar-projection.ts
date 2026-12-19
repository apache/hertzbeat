/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { joinSampleOrigins, shiftSampleOrigins } from '@/shared/metric-sample-origin';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricSourceResult } from './metric-composition';
import { moveMetricWindow, mergeMetricWindows } from './metric-calendar-plan';
import { metricLabelIdentity, metricNumber, type MetricSeries } from './metric-series';
import { nativeHistogramJson, shiftHistogramSamples, type HistogramSamples } from './native-histogram';

export type MetricProjection = {
  range: ExactTimeWindow;
  seconds: number;
  source: MetricSourceResult;
  includes?: (time: number) => boolean;
};

function sliceSeries(series: MetricSeries, part: MetricProjection): MetricSeries | undefined {
  const { range, seconds } = part;
  const offset = seconds * 1000;
  const inside = (time: number) => time >= range.from && time <= range.to && (!part.includes || part.includes(time));
  const points = series.points
    .filter(point => inside(Number(point[0])))
    .map(([time, ...sample]) => [Number(time) + offset, ...sample]);
  const histograms = shiftHistogramSamples(
    series.histograms?.filter(sample => inside(sample.timestamp)),
    offset
  );
  if (!points.length && !histograms?.length) return undefined;
  const bucketEdges = series.bucketEdges
    ?.filter((edge, i, edges) => inside(edge) || (i > 0 && inside(edges[i - 1]!)))
    .map(edge => edge + offset);
  const sampleOrigins = shiftSampleOrigins(series.sampleOrigins, offset, inside);
  return { ...series, points, histograms, bucketEdges, sampleOrigins };
}

function sameMeasurement(first: MetricSeries, item: MetricSeries) {
  return (
    first.unit === item.unit &&
    first.histogramUnit === item.histogramUnit &&
    Boolean(first.histograms) === Boolean(item.histograms)
  );
}

function mergeSamples(
  item: MetricSeries,
  values: Map<number, unknown[]>,
  distributions: Map<number, HistogramSamples[number]>
) {
  for (const point of item.points) {
    const time = Number(point[0]);
    const previous = values.get(time);
    if (
      previous &&
      (metricNumber(previous[1]) !== metricNumber(point[1]) || (previous[1] === null) !== (point[1] === null))
    )
      return false;
    values.set(time, point);
  }
  for (const sample of item.histograms ?? []) {
    const previous = distributions.get(sample.timestamp);
    if (previous && nativeHistogramJson(previous.histogram) !== nativeHistogramJson(sample.histogram)) return false;
    distributions.set(sample.timestamp, sample);
  }
  return true;
}

function joinSeries(
  items: MetricSeries[],
  missing: ExactTimeWindow[],
  refId: string,
  index: number
): MetricSeries | undefined {
  const first = items[0]!;
  const values = new Map<number, unknown[]>();
  const distributions = new Map<number, HistogramSamples[number]>();
  for (const item of items) {
    if (!sameMeasurement(first, item) || !mergeSamples(item, values, distributions)) return undefined;
  }
  if (!first.histograms)
    for (const range of missing) if (!values.has(range.from)) values.set(range.from, [range.from, null]);
  const points = [...values.values()].sort((a, b) => Number(a[0]) - Number(b[0]));
  const histograms = first.histograms && [...distributions.values()].sort((a, b) => a.timestamp - b.timestamp);
  const bucketEdges =
    first.bucketEdges && [...new Set(items.flatMap(item => item.bucketEdges ?? []))].sort((a, b) => a - b);
  const sampleOrigins = joinSampleOrigins(items.map(item => item.sampleOrigins));
  if (sampleOrigins === false) return undefined;
  return {
    ...first,
    key: refId + '-' + index,
    refId,
    name: refId,
    points,
    histograms,
    bucketEdges,
    sampleOrigins,
    allowsGaps: true
  };
}

function projectedGaps({ source, range, seconds }: MetricProjection) {
  return (source.missingWindows ?? []).flatMap(window => {
    const from = Math.max(range.from, window.from),
      to = Math.min(range.to, window.to);
    return from <= to ? [moveMetricWindow({ from, to }, seconds)] : [];
  });
}

function groupProjectedSeries(parts: MetricProjection[], physical: boolean) {
  const groups = new Map<string, MetricSeries[]>();
  const reads = new Set<string>();
  let usesFrameOrder = false;
  for (const part of parts) {
    for (const item of part.source.series) {
      const slice = sliceSeries(item, part);
      if (!slice) continue;
      reads.add(part.source.refId);
      usesFrameOrder ||= !item.streamId;
      const key = physical ? (item.streamId ?? part.source.refId + '/' + item.key) : metricLabelIdentity(item);
      const group = groups.get(key) ?? [];
      group.push(slice);
      groups.set(key, group);
    }
  }
  // A legacy frame number is local to its own read. It cannot identify a physical stream across reads.
  return physical && reads.size > 1 && usesFrameOrder ? undefined : groups;
}

/** Translate only contributed instants. A repeated local hour can use the same historical observations twice. */
export function projectCalendarSegments(
  refId: string,
  parts: MetricProjection[],
  gaps: ExactTimeWindow[],
  physical: boolean
): MetricSourceResult {
  const failed = parts.find(({ source }) => source.state !== 'ready' && source.state !== 'empty');
  if (failed) return { ...failed.source, refId, series: [] };
  const groups = groupProjectedSeries(parts, physical);
  if (!groups) return { refId, state: 'contract_error', series: [] };
  const missingWindows = mergeMetricWindows([...gaps, ...parts.flatMap(projectedGaps)]);
  const series: MetricSeries[] = [];
  for (const group of groups.values()) {
    const item = joinSeries(group, physical ? [] : missingWindows, refId, series.length);
    if (!item) return { refId, state: 'contract_error', series: [] };
    series.push(item);
  }
  const state = series.some(item => item.points.some(point => metricNumber(point[1]) !== undefined))
    ? 'ready'
    : 'empty';
  const provenance = parts.find(part => part.source.provenance)?.source.provenance;
  return { refId, state, series, missingWindows, ...(provenance && { provenance }) };
}
