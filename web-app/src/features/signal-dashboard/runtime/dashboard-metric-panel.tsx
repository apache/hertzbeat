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

import {
  NativeHistogramChart,
  HertzBeatMetricTimeSeriesResult,
  type HertzBeatMetricQuery,
  type HertzBeatMetricQueryOutcome
} from '@/platform/perses';
import type { HertzBeatMetricCompositionQuery, HertzBeatQueryOutcome } from '@/platform/perses';
import type { MetricComposition, MetricView } from '@/platform/perses';
import { metricSourceOutcome } from '@/platform/perses';
import type { DashboardPanelRuntimeProps } from '../model/dashboard-panel-runtime-model';
import { DashboardMetricComposition } from './dashboard-metric-composition';
type Props = {
  data:
    | { kind: 'metrics'; query: HertzBeatMetricQuery; outcome: HertzBeatMetricQueryOutcome }
    | {
        kind: 'metric-composition';
        query: HertzBeatMetricCompositionQuery;
        outcome: HertzBeatQueryOutcome<MetricComposition>;
      };
  plugin: DashboardPanelRuntimeProps['panel']['spec']['plugin'];
  common: {
    title: string;
    ariaLabel: string;
    runtimeIdentity: string;
    messages: DashboardPanelRuntimeProps['messages'];
    className: string | undefined;
    variant: 'fill';
  };
  timeZone?: string | undefined;
};
export function DashboardMetricPanel({ data, plugin, common, timeZone }: Props) {
  if (data.kind === 'metric-composition')
    return (
      <DashboardMetricComposition
        {...common}
        query={data.query}
        outcome={data.outcome}
        timeZone={timeZone}
        view={panelView(plugin)}
      />
    );
  if (data.kind === 'metrics' && plugin.kind === 'TimeSeriesChart' && plugin.spec.metricView) {
    const outcome = scalarComposition(data);
    return (
      <DashboardMetricComposition
        {...common}
        query={data.query}
        outcome={outcome}
        view={panelView(plugin)}
        timeZone={timeZone}
      />
    );
  }
  const multiple = data.outcome.state === 'ready' && data.outcome.data.series.length > 1;
  return (
    <NativeHistogramChart
      series={plugin.kind === 'TimeSeriesChart' && data.outcome.state === 'ready' ? data.outcome.data.series : []}
    >
      <HertzBeatMetricTimeSeriesResult
        {...common}
        query={data.query}
        outcome={data.outcome}
        timeSeriesCompact={!data.query.metric.monitor && !multiple}
        timeSeriesLegend={multiple}
        timeSeriesDisplay={plugin.kind === 'TimeSeriesChart' ? plugin.spec.visual?.display : undefined}
        timeWindowChangeEnabled={false}
      />
    </NativeHistogramChart>
  );
}

function panelView(plugin: Props['plugin']): MetricView {
  const spec = plugin.kind === 'TimeSeriesChart' ? plugin.spec : undefined;
  const view: MetricView = spec?.metricView ?? { mode: 'chart', hidden: [] };
  const display = spec?.visual?.display;
  if (!display || view.chart?.display) return view;
  return { ...view, chart: { ...view.chart, display } };
}

function scalarComposition(data: {
  query: import('@/platform/perses').HertzBeatMetricQuery;
  outcome: import('@/platform/perses').HertzBeatMetricQueryOutcome;
}) {
  return data.outcome.state === 'ready'
    ? {
        ...data.outcome,
        data: {
          plan: { version: 1 as const, queries: [{ refId: 'a', metric: data.query.metric.name }], formulas: [] },
          sources: [metricSourceOutcome('a', data.outcome)],
          formulas: []
        }
      }
    : data.outcome;
}
