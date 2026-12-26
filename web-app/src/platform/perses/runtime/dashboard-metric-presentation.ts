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

import type { TimeSeriesData } from '@perses-dev/spec';
import type { HertzBeatDashboardDocument } from '../model/hertzbeat-dashboard-document';
import { displayScale, metricDisplayScale, type MetricDisplayUnit } from '../metrics/metric-display-unit';
import { metricAxisBoundsValid, type MetricAxisDomain } from '../metrics/metric-axis-domain';
import { PersesSignalDataError } from './perses-signal-data';

type Plugin = HertzBeatDashboardDocument['spec']['panels'][string]['spec']['plugin'];
export type DashboardMetricPresentation = {
  kind: Plugin['kind'];
  spec?: Record<string, unknown>;
  max?: number;
  timeZone?: string;
};

type Format = { unit?: string; decimalPlaces?: number };
type Bounds = { min?: number; max?: number };
type Options = Bounds & {
  format?: Format;
  yAxis?: Bounds & { format?: Format };
  metricView?: { chart?: Bounds };
  thresholds?: { mode?: string; steps?: { value: number }[]; max?: number };
  querySettings?: { queryIndex: number; format?: Format }[];
  mappings?: { kind: string; spec: Record<string, unknown> }[];
};
export function dashboardMetricPresentation(
  samples: TimeSeriesData,
  panel: DashboardMetricPresentation | undefined,
  source: string | undefined,
  queryIndex?: number
) {
  const data = panel?.kind === 'HistogramChart' ? { ...samples, series: samples.series.map(latestHistogram) } : samples;
  if (!panel?.spec) return { data, panel, unit: source };
  const options = metricPanelOptions(panel.kind, panel.spec);
  const converted =
    source || (panel.kind === 'TimeSeriesChart' && data.series.length > 0)
      ? convertMetricUnits(data, options, panel.kind, source, queryIndex ?? 0)
      : { data, unit: source };
  if (panel.kind === 'StatChart') resolveStatThresholds(options, queryIndex !== undefined);
  return { ...converted, panel: { ...panel, spec: options } };
}

function metricPanelOptions(kind: Plugin['kind'], spec: Record<string, unknown>) {
  const options = structuredClone(spec) as Options;
  const bounds = options.metricView?.chart;
  // Both saved bound formats use source units. Apply the view before converting the primary axis.
  if (kind === 'TimeSeriesChart' && (bounds?.min !== undefined || bounds?.max !== undefined)) {
    setChartBounds((options.yAxis ??= {}), bounds);
  }
  return options;
}

function setChartBounds(axis: Bounds, bounds: MetricAxisDomain | undefined) {
  if (bounds?.min !== undefined) axis.min = bounds.min;
  if (bounds?.max !== undefined) axis.max = bounds.max;
  if (!metricAxisBoundsValid(axis)) throw new PersesSignalDataError();
}

function convertMetricUnits(
  data: TimeSeriesData,
  options: Options,
  kind: Plugin['kind'],
  source: string | undefined,
  queryIndex: number
) {
  const reported = source ?? 'decimal';
  const { unit, sampleUnit } = presentationUnits(options, kind, reported, queryIndex);
  const scale = displayScale(reported, sampleUnit);
  if (scale === undefined) throw new PersesSignalDataError();
  // Reference lines use the primary axis even if this query overrides its sample unit.
  const axisScale = displayScale(reported, unit);
  if (axisScale !== undefined && axisScale !== 1) scaleOptions(options, axisScale);
  return { data: scale === 1 ? data : scaleData(data, scale), unit: source === undefined ? undefined : sampleUnit };
}

function resolveStatThresholds(options: Options, usesPluginDefaults: boolean) {
  const thresholds = options.thresholds;
  if (thresholds?.mode !== 'percent') return;
  // Single-query gauges default to 100. The upstream multi-query gauge defaults to 1 outside the percent unit.
  const maximum = thresholds.max ?? (usesPluginDefaults && options.format?.unit !== 'percent' ? 1 : 100);
  thresholds.steps?.forEach(step => {
    step.value = (step.value * maximum) / 100;
  });
  thresholds.mode = 'absolute';
}

// The Perses histogram reads the first distribution. Heatmaps use the entire time range.
function latestHistogram(series: TimeSeriesData['series'][number]) {
  if (!series.histograms?.length) return series;
  const latest = series.histograms.reduce((a, b) => (a[0] > b[0] ? a : b));
  return { ...series, histograms: [latest] };
}

function presentationUnits(options: Options, kind: Plugin['kind'], source: string, index: number) {
  const axis = kind === 'TimeSeriesChart';
  const format = axis ? options.yAxis?.format : options.format;
  const unit = displayUnit(format, source);
  if (format) format.unit = unit;
  const override = axis ? options.querySettings?.find(setting => setting.queryIndex === index)?.format : undefined;
  return { unit, sampleUnit: displayUnit(override, unit) };
}

function displayUnit(format: Format | undefined, fallback: string) {
  return format?.unit && format.unit !== 'decimal' ? format.unit : fallback;
}
function scaledValue(value: number, scale: number) {
  const scaled = value * scale;
  if (!Number.isFinite(scaled) || (value !== 0 && scaled === 0)) throw new PersesSignalDataError();
  return scaled;
}

function scaleData(data: TimeSeriesData, scale: number): TimeSeriesData {
  return {
    ...data,
    series: data.series.map(series => ({
      ...series,
      values: series.values.map(([time, value]) => [time, value === null ? null : scaledValue(value, scale)])
    }))
  };
}

function scaleOptions(options: Options, scale: number) {
  const thresholds = options.thresholds;
  if (thresholds?.max !== undefined) thresholds.max = scaledValue(thresholds.max, scale);
  if (thresholds?.mode !== 'percent')
    thresholds?.steps?.forEach(step => {
      step.value = scaledValue(step.value, scale);
    });
  for (const bounds of [options, options.yAxis]) {
    if (bounds?.max !== undefined) bounds.max = scaledValue(bounds.max, scale);
    if (bounds?.min !== undefined) bounds.min = scaledValue(bounds.min, scale);
  }
  scaleMappings(options, scale);
}

function scaleMappings(options: Options, scale: number) {
  for (const { kind, spec } of options.mappings ?? []) {
    for (const key of kind === 'Range' ? ['from', 'to'] : kind === 'Value' ? ['value'] : []) {
      if (typeof spec[key] === 'number') spec[key] = scaledValue(spec[key], scale);
    }
  }
}

export function fixedMetricChart(
  data: TimeSeriesData,
  panel: DashboardMetricPresentation | undefined,
  units: readonly (string | undefined)[],
  target: Exclude<MetricDisplayUnit, 'auto'>,
  domain?: MetricAxisDomain,
  seriesUnits = units
) {
  const scale = metricDisplayScale(units, target);
  if (scale === undefined) return null;
  const reported = new Set(seriesUnits).size === 1 ? seriesUnits[0] : undefined;
  const label = target === 'source' ? reported : target;
  const yDomain = scaledDomain(domain, scale);
  const spec = fixedChartOptions(panel, scale, label, yDomain);
  const scaled = scale === 1 ? data : scaleData(data, scale);
  if (scaled.series.some(series => series.values.some(([, value]) => value !== null && !Number.isFinite(value))))
    return null;
  const series = scaled.series.map((entry, i) => {
    const suffix = label ?? seriesUnits[i];
    return suffix ? { ...entry, formattedName: (entry.formattedName ?? entry.name) + ' (' + suffix + ')' } : entry;
  });
  return {
    data: { ...scaled, series },
    panel: { ...panel, kind: 'TimeSeriesChart' as const, spec },
    yDomain,
    unit: 'decimal'
  };
}

function scaledDomain(domain: MetricAxisDomain | undefined, scale: number) {
  return (
    domain && {
      min: domain.min === undefined ? undefined : scaledValue(domain.min, scale),
      max: domain.max === undefined ? undefined : scaledValue(domain.max, scale)
    }
  );
}

function fixedChartOptions(
  panel: DashboardMetricPresentation | undefined,
  scale: number,
  label: string | undefined,
  domain?: MetricAxisDomain
) {
  const options = structuredClone(panel?.spec ?? {}) as Options;
  if (scale !== 1) scaleOptions(options, scale);
  const format = { unit: 'decimal' as const, shortValues: true };
  // The chosen fixed unit also applies to the native tooltip and legend. Keep any saved precision.
  const axis = { ...options.yAxis, format: { ...options.yAxis?.format, ...format }, label, show: true };
  setChartBounds(axis, domain);
  for (const setting of options.querySettings ?? []) delete setting.format;
  return { ...options, yAxis: axis };
}
