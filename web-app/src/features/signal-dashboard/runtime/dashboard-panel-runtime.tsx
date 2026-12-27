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

import { DashboardConfiguredResults } from './dashboard-configured-results';
import { selectableDashboardTable } from '../model/dashboard-table-display';
import { DashboardLogAnalysis } from './dashboard-log-analysis';
import { DashboardMonitorSamples } from './dashboard-monitor-samples';
import { DashboardPanelActions } from './dashboard-panel-actions';
import { useTranslation } from 'react-i18next';
import { dashboardLogDisplay, dashboardTraceDisplay, dashboardTracePalette } from '../model/dashboard-table-display';
import { lazy, Suspense, type ReactNode } from 'react';
import { DashboardTraceAnalytics } from './dashboard-trace-analytics';
import { dashboardMetricLegend } from '../model/dashboard-metric-legend';
import { DashboardMetricPanel } from './dashboard-metric-panel';
import { classifyExploreSignalError } from '@/features/explore';

import {
  HertzBeatLogsTableResult,
  HertzBeatTraceTableResult,
  HertzBeatTracingGanttChartResult
} from '@/platform/perses';
import type { DashboardPanelRuntimeProps } from '../model/dashboard-panel-runtime-model';
import { formatMetricWindowLimit, metricDayMs } from '@/shared/time/metric-calendar-range';
import { dashboardPanelWindowLimit } from '../model/dashboard-panel-window';
import { useDashboardPanelQuery } from './use-dashboard-panel-query';

const EmbeddedServiceMap = lazy(async () => ({ default: (await import('@/features/topology')).EmbeddedServiceMap }));
const EmbeddedEndpointChart = lazy(async () => ({
  default: (await import('@/features/services')).EmbeddedEndpointChart
}));

export function DashboardPanelRuntime(props: DashboardPanelRuntimeProps) {
  const plugin = props.panel.spec.plugin;
  const maximum = exceededLimit(props);
  if (maximum !== undefined) return <PanelWindowLimit maximum={maximum} />;
  if (plugin.kind === 'Markdown')
    return props.enabled ? (
      <DashboardConfiguredResults props={props} results={[]} />
    ) : (
      <div className={props.className}>{props.messages.inactive}</div>
    );
  if (plugin.kind !== 'HertzBeatEndpointChart' && plugin.kind !== 'HertzBeatServiceMap')
    return <QueryPanelRuntime {...props} />;
  return (
    <div className={props.className}>
      {props.enabled ? (
        <Suspense fallback={props.messages.loading}>
          {plugin.kind === 'HertzBeatServiceMap' ? (
            <EmbeddedServiceMap
              scope={plugin.spec}
              window={props.timeWindow}
              timeZone={props.timeZone ?? 'UTC'}
              revision={props.refreshRevision}
              editing={props.rowAccess?.editing ?? false}
            />
          ) : (
            <EmbeddedEndpointChart
              scope={plugin.spec}
              window={props.timeWindow}
              timeZone={props.timeZone ?? 'UTC'}
              revision={props.refreshRevision}
            />
          )}
        </Suspense>
      ) : (
        props.messages.inactive
      )}
    </div>
  );
}

function exceededLimit({ enabled, panel, timeWindow }: DashboardPanelRuntimeProps) {
  if (!enabled) return undefined;
  const limit = dashboardPanelWindowLimit(panel);
  return timeWindow.to - timeWindow.from > limit ? limit : undefined;
}

function PanelWindowLimit({ maximum }: { maximum: number }) {
  const { t, i18n } = useTranslation();
  const days = maximum / metricDayMs;
  const label =
    Number.isInteger(days) && days > 1
      ? t('exploreMetric.panelWindowDays', { count: days })
      : t('exploreMetric.windowLimit', { duration: formatMetricWindowLimit(maximum, i18n.language) });
  return <p role="status">{label}</p>;
}

/** Query actions follow runtime state; the dashboard owns headings and the containing surface. */
function QueryPanelRuntime(props: DashboardPanelRuntimeProps) {
  const { result, resolution, runtimeIdentity } = useDashboardPanelQuery(props);
  const title = props.panel.spec.display.name;
  const state = (content: ReactNode, alert = false) => (
    <div className={props.className} role={alert ? 'alert' : 'status'} aria-label={title}>
      {content}
    </div>
  );
  const loading = props.enabled && resolution.state === 'ready' && result.isFetching;
  const failed = result.isError || hasFailedQuery(result.data);
  let content: ReactNode;
  if (!props.enabled) content = state(props.messages.inactive);
  else if (resolution.state === 'invalid') content = state(props.messages.failures['perses.query.invalid'], true);
  else if (result.isError) content = state(props.messages.failures[panelFailureKey(resolution, result.error)], true);
  else if (result.isFetching || !result.data) content = state(props.messages.loading);
  else
    content = (
      <DashboardMonitorSamples result={result.data} plugin={props.panel.spec.plugin} timeZone={props.timeZone}>
        <ResolvedDashboardPanel props={props} result={result.data} runtimeIdentity={runtimeIdentity} />
      </DashboardMonitorSamples>
    );
  return (
    <>
      {props.actions && panelActionsEnabled(props, resolution.state) && (
        <DashboardPanelActions actions={props.actions} loading={loading} failed={failed} />
      )}
      {content}
    </>
  );
}

type PanelResult = NonNullable<ReturnType<typeof useDashboardPanelQuery>['result']['data']>;
function hasFailedQuery(result: PanelResult | undefined) {
  return result?.outcome.state === 'error' || !!result?.additional.some(row => row.outcome.state === 'error');
}

function panelFailureKey(
  resolution: ReturnType<typeof useDashboardPanelQuery>['resolution'],
  error: unknown
): keyof DashboardPanelRuntimeProps['messages']['failures'] {
  if (resolution.state !== 'ready' || resolution.query.signal !== 'logs' || !resolution.query.logCalculatedV2)
    return 'perses.query.unavailable';
  const kind = classifyExploreSignalError(error);
  if (kind === 'calculated_budget_exceeded') return 'perses.query.overloaded';
  if (kind === 'invalid_query' || kind === 'invalid_filter' || kind === 'calculated_invalid_pattern')
    return 'perses.query.invalid';
  if (kind === 'permission') return 'perses.query.permission';
  if (kind === 'contract_error') return 'perses.query.contract';
  return 'perses.query.unavailable';
}

function panelActionsEnabled(props: DashboardPanelRuntimeProps, resolution: string) {
  return resolution === 'ready' && (props.enabled || props.actions?.cancelled);
}

type ResolvedProps = {
  props: DashboardPanelRuntimeProps;
  result: PanelResult;
  runtimeIdentity: string;
};

function displayResult(result: PanelResult, plugin: PanelPlugin): PanelResult {
  if (
    plugin.kind !== 'TimeSeriesChart' ||
    result.kind !== 'metrics' ||
    result.additional.length ||
    result.outcome.state !== 'ready'
  )
    return result;
  const { outcome } = result;
  const series = dashboardMetricLegend(outcome.data.series, result.query.metric);
  if (series === outcome.data.series) return result;
  return { ...result, outcome: { ...outcome, data: { ...outcome.data, series } } };
}

function ResolvedDashboardPanel({ props, result, runtimeIdentity }: ResolvedProps) {
  const { t } = useTranslation();
  const title = props.panel.spec.display.name;
  const common = {
    title,
    ariaLabel: title,
    messages: props.messages,
    className: props.className,
    runtimeIdentity,
    variant: 'fill' as const
  };
  const plugin = props.panel.spec.plugin;
  const data = displayResult(result, plugin);
  if (usesPluginSnapshot(plugin, data))
    return <DashboardConfiguredResults props={props} results={[data, ...data.additional]} />;
  if (data.kind === 'metrics' || data.kind === 'metric-composition')
    return <DashboardMetricPanel data={data} plugin={plugin} common={common} timeZone={props.timeZone} />;
  if (data.kind === 'log-analysis')
    return <DashboardLogAnalysis {...data} timeZone={props.timeZone} messages={props.messages} />;
  if (data.kind === 'logs' || data.kind === 'calculated-logs')
    return (
      <HertzBeatLogsTableResult
        {...common}
        query={data.query}
        outcome={data.outcome}
        preserveLogOrder={data.kind === 'calculated-logs'}
        logDisplay={dashboardLogDisplay(
          plugin,
          data.outcome.state === 'ready' ? data.outcome.data.rows : [],
          t,
          data.query.sort,
          props.timeZone,
          data.query.logSort,
          data.kind === 'calculated-logs' ? data.calculated : undefined
        )}
      />
    );
  if (data.kind === 'trace-table')
    return (
      <HertzBeatTraceTableResult
        {...common}
        query={data.query}
        outcome={data.outcome}
        traceDisplay={dashboardTraceDisplay(plugin)}
      />
    );
  if (data.kind === 'trace-spans' || data.kind === 'trace-groups')
    return (
      <DashboardTraceAnalytics
        {...data}
        display={dashboardTraceDisplay(plugin)}
        timeZone={props.timeZone}
        paletteMode={dashboardTracePalette(plugin)}
      />
    );
  return <HertzBeatTracingGanttChartResult {...common} query={data.query} outcome={data.outcome} />;
}

type PanelPlugin = DashboardPanelRuntimeProps['panel']['spec']['plugin'];
function usesPluginSnapshot(plugin: PanelPlugin, data: PanelResult) {
  if (data.additional.length) return true;
  if (['trace-groups', 'trace-spans', 'log-analysis'].includes(data.kind)) return false;
  if (selectableDashboardTable(plugin)) return true;
  if (plugin.kind === 'TracingGanttChart') return Object.keys(plugin.spec).length > 0;
  if (plugin.kind === 'TraceTable') return !!(plugin.spec.visual || plugin.spec.links);
  if (plugin.kind === 'LogsTable')
    return Object.keys(plugin.spec).some(key => !['columns', 'density', 'allowWrap', 'showTime'].includes(key));
  return plugin.kind !== 'TimeSeriesChart' || usesTimeSeriesOptions(plugin.spec);
}

function usesTimeSeriesOptions(options: Extract<PanelPlugin, { kind: 'TimeSeriesChart' }>['spec']) {
  const view = options.metricView;
  if (view && (view.mode !== 'chart' || view.distribution || view.hidden.length)) return false;
  return (
    Object.keys(options).some(key => key !== 'metricView' && key !== 'visual') ||
    Object.keys(options.visual ?? {}).some(key => key !== 'display')
  );
}
