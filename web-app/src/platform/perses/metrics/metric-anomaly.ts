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

import type { ExactTimeWindow } from '@/shared/query-context';
import type { AnomalyEdge, MetricAnomalies } from '@/shared/query-context/metric-anomaly-function';
import { anomalyHistoryWindows } from './metric-anomaly-history';
import { anomalyEstimates } from './metric-anomaly-model';
import type { MetricEvaluationPlan } from './metric-comparison-plan';
import type { MetricFormulaResult, MetricSourceResult } from './metric-composition';
import { measuredHistorySeries, measuredMetricHistory } from './metric-measured-history';
import { metricTemporalControl, type MetricQueryRow } from './metric-plan';
import { metricControlWindowLimit } from './metric-rollup-plan';
import { metricLabelIdentity, metricNumber, type MetricSeries } from './metric-series';

type History = NonNullable<ReturnType<typeof measuredMetricHistory>>;
type EarlierRead = (range: ExactTimeWindow, observations: boolean) => Promise<MetricSourceResult>;
const edges: AnomalyEdge[] = ['lower', 'upper'];

function collectSamples(line: MetricSeries, history: MetricSeries[], window: ExactTimeWindow) {
  const samples = new Map<number, number>();
  const visible = new Set<number>();
  const inside = (time: number) => time >= window.from && time <= window.to;
  for (const s of [...history, line]) {
    if (s.unit !== line.unit) return;
    for (const [stamp, reading] of s.points) {
      const time = metricNumber(stamp);
      if (time === undefined || !Number.isSafeInteger(time)) return;
      if (s === line && !inside(time)) continue;
      if (s === line) visible.add(time);
      const value = metricNumber(reading);
      if (value === undefined) continue;
      if (samples.has(time) && samples.get(time) !== value) return;
      samples.set(time, value);
    }
  }
  return { samples, visible };
}

function bandTicks(visible: Set<number>, step?: number) {
  const ticks = [...visible].sort((a, b) => a - b);
  const deltas = ticks.slice(1).map((t, i) => t - ticks[i]!);
  const smallest = deltas.reduce((a, b) => Math.min(a, b), Infinity);
  const cadence = step ?? (deltas.filter(d => d === smallest).length >= 2 ? smallest : undefined);
  return ticks.flatMap((t, i) => (cadence && i && t - ticks[i - 1]! > cadence ? [ticks[i - 1]! + cadence, t] : [t]));
}

function bandSeries(
  id: string,
  line: MetricSeries,
  history: MetricSeries[],
  settings: MetricAnomalies,
  window: ExactTimeWindow,
  step?: number
) {
  const data = collectSamples(line, history, window);
  if (!data) return;
  const bands = anomalyEstimates(data.samples, data.visible, settings, step);
  const times = bandTicks(data.visible, step);
  const pair = id + ':' + metricLabelIdentity(line);
  const series = edges.map(edge => {
    const name = id + '.anomalies.' + edge;
    return {
      refId: id,
      key: pair + '/' + edge,
      name,
      alias: name,
      labels: line.labels,
      unit: line.unit,
      allowsGaps: true,
      anomalyBand: { pair, edge },
      points: times.map(t => [t, bands.get(t)?.[edge] ?? null])
    };
  });
  return { series, estimated: bands.size > 0 };
}

async function readGroups(
  ranges: ExactTimeWindow[],
  row: MetricQueryRow,
  mode: History['mode'],
  load: EarlierRead,
  signal?: AbortSignal
) {
  const groups = new Map<string, MetricSeries[]>();
  for (const range of ranges) {
    signal?.throwIfAborted();
    const response = await load(range, mode === 'observations');
    const batch = measuredHistorySeries(row, response, mode);
    if (!batch) return;
    for (const group of batch) {
      if (group.points.some(([t]) => Number(t) < range.from || Number(t) > range.to)) return;
      const key = metricLabelIdentity(group);
      const rows = groups.get(key) ?? [];
      rows.push(group);
      groups.set(key, rows);
    }
  }
  return groups;
}

function firstMeasurement(series: MetricSeries[], window: ExactTimeWindow) {
  for (const group of series) {
    for (const [stamp, reading] of group.points) {
      const time = metricNumber(stamp);
      if (time !== undefined && time >= window.from && time <= window.to && metricNumber(reading) !== undefined)
        return time;
    }
  }
}

async function historicalBands(
  id: string,
  settings: MetricAnomalies,
  row: MetricQueryRow,
  input: History,
  window: ExactTimeWindow,
  load: EarlierRead,
  signal?: AbortSignal
): Promise<Pick<MetricFormulaResult, 'state' | 'reason' | 'series'>> {
  const anchor = firstMeasurement(input.series, window);
  if (anchor === undefined) return { state: 'empty', series: [] };
  const ranges = anomalyHistoryWindows(
    window,
    settings,
    anchor,
    input.fixed,
    metricControlWindowLimit(metricTemporalControl(row))
  );
  if (!ranges) return { state: 'unavailable', reason: 'history', series: [] };
  const groups = await readGroups(ranges, row, input.mode, load, signal);
  if (!groups) return { state: 'unavailable', reason: 'source', series: [] };
  const outputs = input.series.map(s =>
    bandSeries(id, s, groups.get(metricLabelIdentity(s)) ?? [], settings, window, input.fixed)
  );
  if (outputs.some(output => !output)) return { state: 'unavailable', reason: 'source', series: [] };
  const series = outputs.flatMap(output => output?.series ?? []);
  if (series.some(s => s.points.some(([, v]) => v !== null))) return { state: 'ready', series };
  const reason = outputs.some(output => output?.estimated) ? 'precision' : 'history';
  return { state: 'unavailable', reason, series: [] };
}

export async function loadMetricAnomalies(
  plan: MetricEvaluationPlan,
  row: MetricQueryRow,
  source: MetricSourceResult,
  observations: MetricSourceResult | undefined,
  read: EarlierRead,
  signal?: AbortSignal
) {
  const formulas = new Map<string, MetricFormulaResult>();
  const cache = new Map<string, MetricSourceResult>();
  async function load(range: ExactTimeWindow, physical: boolean) {
    const key = range.from + '/' + range.to;
    const result = cache.get(key) ?? (await read(range, physical));
    cache.set(key, result);
    return result;
  }
  for (const { id, expression, ast } of plan.formulas) {
    if (ast?.kind !== 'anomalies' || ast.operand.kind !== 'ref' || ast.operand.name !== row.refId) continue;
    const input = measuredMetricHistory(row, source, observations);
    const result =
      input && plan.window
        ? await historicalBands(id, ast.anomalies, row, input, plan.window, load, signal)
        : { state: 'unavailable' as const, reason: 'source' as const, series: [] };
    formulas.set(id, { id, expression, ...result });
  }
  return formulas;
}
