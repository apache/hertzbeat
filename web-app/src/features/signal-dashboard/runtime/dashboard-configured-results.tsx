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

import { dashboardLogDisplay, dashboardTraceDisplay, selectableDashboardTable } from '../model/dashboard-table-display';
import { DashboardRowTools } from './dashboard-row-tools';
import type { TFunction } from 'i18next';
import { lazy, Suspense, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  compositionSeries,
  dashboardMetricPresentation,
  presentDashboardQueryChart,
  type DashboardChartQuery,
  hasHistogramSeries,
  loadDashboardSnapshot,
  metricDisplayData,
  sourceFormat,
  toPersesTimeSeriesData,
  toPersesTraceSearchData,
  toPersesTraceDetailData,
  toPersesLogData
} from '@/platform/perses';
import type { DashboardPanelRuntimeProps } from '../model/dashboard-panel-runtime-model';
import type { useDashboardPanelQuery } from './use-dashboard-panel-query';

import { combinedCoverage, combinedTableResults } from './dashboard-table-results';

const Snapshot = lazy(loadDashboardSnapshot);
type First = NonNullable<ReturnType<typeof useDashboardPanelQuery>['result']['data']>;
type Row = First['additional'][number];

type Plugin = DashboardPanelRuntimeProps['panel']['spec']['plugin'];
type Display = {
  count: number;
  unit?: string | undefined;
  options?: Record<string, unknown> | undefined;
} & (DashboardChartQuery | { data: unknown; units?: undefined });
type Failure = { error: ReactNode };

export function DashboardConfiguredResults({ props, results }: { props: DashboardPanelRuntimeProps; results: Row[] }) {
  const { t } = useTranslation();
  const { panel, messages, timeWindow } = props;
  const coverage = combinedCoverage(results);
  const rows = combinedTableResults(results, panel.spec.plugin.kind);
  const output = collectResults(rows, props, t);
  if ('error' in output) return <p role="alert">{output.error}</p>;
  if (results.length && !output.count) return <p role="status">{messages.empty}</p>;
  const selectable = selectableDashboardTable(panel.spec.plugin);
  const monitor =
    rows.length && rows.every(row => row.kind === 'metrics' && row.query.metric.monitor)
      ? { timeZone: props.timeZone ?? 'UTC', units: rows.map(monitorUnit) }
      : undefined;
  const definition = {
    ...panel,
    spec: {
      ...panel.spec,
      queries: panel.spec.queries.slice(0, rows.length),
      plugin: { kind: panel.spec.plugin.kind, spec: output.options }
    }
  };
  return (
    <div className={props.className}>
      <Suspense fallback={<p role="status">{messages.loading}</p>}>
        <Snapshot
          key={JSON.stringify([props.rowAccess, panel.spec.plugin, props.refreshRevision])}
          definition={definition}
          monitor={monitor}
          samples={output.samples}
          consistentSeries={output.consistentSeries}
          table={projectTable(props, rows[0], t)}
          timeWindow={timeWindow}
          rowTools={
            selectable
              ? rows => (
                  <DashboardRowTools key={JSON.stringify([panel.spec.plugin, rows])} selection={rows} props={props} />
                )
              : undefined
          }
        />
        {coverage && <span role="status">{coverage === true ? messages.truncated : messages.truncationUnknown}</span>}
      </Suspense>
    </div>
  );
}

function monitorUnit(row: Row) {
  return row.kind === 'metrics' && row.outcome.state === 'ready' ? row.outcome.data.series[0]?.unit : undefined;
}

function projectTable(props: DashboardPanelRuntimeProps, row: Row | undefined, t: TFunction) {
  if (!row || row.outcome.state !== 'ready') return;
  const plugin = props.panel.spec.plugin;
  if (plugin.kind === 'LogsTable' && (row.kind === 'logs' || row.kind === 'calculated-logs')) {
    const display = dashboardLogDisplay(
      plugin,
      row.outcome.data.rows,
      t,
      row.query.sort,
      props.timeZone,
      row.query.logSort,
      row.kind === 'calculated-logs' ? row.calculated : undefined
    );
    return { kind: 'logs' as const, display };
  }
  if (plugin.kind === 'TraceTable' && row.kind === 'trace-table') {
    return { kind: 'traces' as const, rows: row.outcome.data.rows, display: dashboardTraceDisplay(plugin)! };
  }
}

function collectResults(results: Row[], props: DashboardPanelRuntimeProps, t: TFunction) {
  const outputs: Display[] = [];
  const plugin = props.panel.spec.plugin;
  let count = 0;
  let primary: Display | undefined;
  let options: Record<string, unknown> = props.panel.spec.plugin.spec;
  try {
    for (const [index, row] of results.entries()) {
      const value = adaptResult(row, props, t, index);
      if ('error' in value) return value;
      if (value.count && !hasQueryAxis(props.panel.spec.plugin, index)) {
        if (primary && value.unit !== primary.unit) return { error: t('signalDashboard.mixedUnits') };
        primary ??= value;
      }
      outputs.push(value);
      count += value.count;
      options = primary?.options ?? value.options ?? options;
    }
    return presentOutputs(outputs, plugin, options, count, t);
  } catch {
    return { error: props.messages.failures['perses.query.contract'] };
  }
}

function presentOutputs(
  outputs: Display[],
  plugin: Plugin,
  options: Record<string, unknown>,
  count: number,
  t: TFunction
) {
  const chart = plugin.kind === 'TimeSeriesChart' ? plugin.spec.metricView?.chart : undefined;
  if (chart) {
    const groups = outputs.map(row => (row.units ? row : { data: { series: [] }, units: [] }));
    const presented = presentDashboardQueryChart(groups, options, chart);
    return presented
      ? { ...presented, count }
      : { error: t('explore.metricChart.incompatibleUnit', { unit: chart.displayUnit }) };
  }
  return {
    samples: outputs.map(row => row.data),
    consistentSeries: undefined,
    count,
    options: snapshotOptions(plugin, options)
  };
}

function hasQueryAxis(plugin: Plugin, index: number) {
  return (
    plugin.kind === 'TimeSeriesChart' && plugin.spec.querySettings?.some(q => q.queryIndex === index && q.format?.unit)
  );
}

function snapshotOptions(plugin: Plugin, options: Record<string, unknown>) {
  return plugin.kind === 'StatChart' && options.thresholds && !options.colorMode
    ? { ...options, colorMode: 'value' }
    : options;
}

function adaptResult(row: Row, props: DashboardPanelRuntimeProps, t: TFunction, index: number): Display | Failure {
  const { plugin } = props.panel.spec;
  if (row.outcome.state === 'error') return { error: props.messages.failures[row.outcome.error.messageKey] };
  if (row.outcome.state === 'empty') return { data: { series: [] }, count: 0 };
  switch (row.kind) {
    case 'trace-gantt':
      return { data: toPersesTraceDetailData(row.outcome.data), count: 1 };
    case 'logs':
    case 'calculated-logs':
      return {
        data: {
          logs: toPersesLogData(
            row.outcome.data,
            props.timeWindow,
            row.kind === 'calculated-logs' || row.query.logSort ? 'preserve' : row.query.sort
          )
        },
        count: row.outcome.data.rows.length
      };
    case 'trace-table':
      return traceResult(row.outcome.data, row.outcome.truncated === true, plugin.kind, t);
    case 'metrics':
      return adaptMetric(row.outcome.data.series, props, row.query.metric.monitor !== undefined, t, index);
    case 'metric-composition':
      return adaptMetric(
        metricDisplayData(
          compositionSeries(row.outcome.data),
          props.timeWindow,
          undefined,
          row.outcome.data.plan.queries
        ).series,
        props,
        false,
        t,
        index
      );
    default:
      return { error: props.messages.failures['perses.query.invalid'] };
  }
}

type Series = Extract<Extract<Row, { kind: 'metrics' }>['outcome'], { state: 'ready' }>['data']['series'];
function adaptMetric(
  series: Series,
  props: DashboardPanelRuntimeProps,
  native: boolean,
  t: TFunction,
  index: number
): Display | Failure {
  const plugin = props.panel.spec.plugin;
  const shape = histogramMismatch(series, plugin);
  if (shape) return { error: t('signalDashboard.shapeMismatch', { shape: t(shape) }) };
  const data = toPersesTimeSeriesData(series, props.timeWindow, native && plugin.kind === 'TimeSeriesChart');
  if (plugin.kind === 'Table')
    for (const entry of data.series) entry.labels = { series: entry.formattedName ?? entry.name, ...entry.labels };
  return presentMetricQuery(data, series, plugin, index, t);
}

function presentMetricQuery(
  data: ReturnType<typeof toPersesTimeSeriesData>,
  series: Series,
  plugin: Plugin,
  index: number,
  t: TFunction
): Display | Failure {
  const unit = series[0]?.unit;
  const units = series.map(entry => entry.unit);
  const target = plugin.kind === 'TimeSeriesChart' ? plugin.spec.metricView?.chart?.displayUnit : undefined;
  if (target && target !== 'auto') return { data, units, count: series.length };
  if (units.some(value => value !== unit)) return { error: t('signalDashboard.mixedUnits') };
  const display = dashboardMetricPresentation(data, plugin, sourceFormat(unit), index);
  return { units, unit: display.unit ?? unit, data: display.data, options: display.panel?.spec, count: series.length };
}
function histogramMismatch(series: Series, plugin: Plugin) {
  if (plugin.kind !== 'HistogramChart' && plugin.kind !== 'HeatMapChart') return;
  const heatmap = plugin.kind === 'HeatMapChart';
  if (!hasHistogramSeries(series) || (heatmap && series.length !== 1))
    return heatmap ? 'signalDashboard.singleHistogramData' : 'signalDashboard.histogramData';
}

function traceResult(
  data: Parameters<typeof toPersesTraceSearchData>[0],
  truncated: boolean,
  kind: Plugin['kind'],
  t: TFunction
): Display | Failure {
  const trace = toPersesTraceSearchData(data, truncated);
  const hits = trace.searchResult ?? [];
  const rows =
    kind === 'ScatterChart' ? hits.filter(hit => hit.durationMs != null && hit.startTimeUnixMs != null) : hits;
  if (!rows.length && hits.length) return { error: t('signalDashboard.traceTimingRequired') };
  return { data: { ...trace, searchResult: rows }, count: rows.length };
}
