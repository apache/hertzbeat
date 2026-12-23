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

import { createElement, useContext, useMemo } from 'react';
import { LogBucketIntervalContext, logBucketChartData } from '../runtime/log-analysis/log-bucket-grid';
import { LogBucketTimestamp } from '../runtime/log-analysis/log-bucket-timestamp';
import { PersesTooltipTimestampContext } from '../runtime/perses-tooltip-context';

import { dynamicImportPluginLoader } from '@perses-dev/plugin-system';
import { LogsTable } from '@perses-dev/logs-table-plugin/lib/index.js';
import { StatChart } from '@perses-dev/stat-chart-plugin/lib/index.js';
import { GaugeChart } from '@perses-dev/gauge-chart-plugin/lib/index.js';
import { Table } from '@perses-dev/table-plugin/lib/index.js';
import type { PanelPlugin, PluginModuleResource } from '@perses-dev/plugin-system';
import { name as logName, version as logVersion, perses as logSpec } from '@perses-dev/logs-table-plugin/package.json';
import {
  name as statName,
  version as statVersion,
  perses as statSpec
} from '@perses-dev/stat-chart-plugin/package.json';
import {
  name as gaugeName,
  version as gaugeVersion,
  perses as gaugeSpec
} from '@perses-dev/gauge-chart-plugin/package.json';
import { name as tableName, version as tableVersion, perses as tableSpec } from '@perses-dev/table-plugin/package.json';
import {
  name as timeSeriesName,
  version as timeSeriesVersion,
  perses as timeSeriesSpec
} from '@perses-dev/timeseries-chart-plugin/package.json';
import {
  TimeSeriesChartPanel,
  createInitialTimeSeriesChartOptions,
  type TimeSeriesChartOptions,
  type TimeSeriesChartProps
} from '@perses-dev/timeseries-chart-plugin/lib/index.js';

import { getPluginModule as getBarChartModule } from '@perses-dev/bar-chart-plugin/lib/getPluginModule.js';
import { getPluginModule as getPieChartModule } from '@perses-dev/pie-chart-plugin/lib/getPluginModule.js';
import { getPluginModule as getHistogramChartModule } from '@perses-dev/histogram-chart-plugin/lib/getPluginModule.js';
import { getPluginModule as getHeatMapChartModule } from '@perses-dev/heatmap-chart-plugin/lib/getPluginModule.js';
import { getPluginModule as getScatterChartModule } from '@perses-dev/scatter-chart-plugin/lib/getPluginModule.js';
import { getPluginModule as getTimeSeriesTableModule } from '@perses-dev/timeseries-table-plugin/lib/getPluginModule.js';
import { getPluginModule as getMarkdownModule } from '@perses-dev/markdown-plugin/lib/getPluginModule.js';
import { getPluginModule as getTracingGanttChartModule } from '@perses-dev/tracing-gantt-chart-plugin/lib/getPluginModule.js';
import { hasAnomalyEdge, withAnomalyBands } from '../runtime/metric-anomaly-chart';
import { hertzBeatSnapshotPluginModule } from './hertzbeat-snapshot-query';
import { hertzBeatSnapshotPlugin, withCompoundPluginKeys } from './perses-plugin-loader';

// This host renders evidence only; its Query form owns authoring and its panel header is hidden.
const timeSeriesRuntime: PanelPlugin<TimeSeriesChartOptions, TimeSeriesChartProps> = {
  PanelComponent: HostTimeSeriesChartPanel,
  supportedQueryTypes: ['TimeSeriesQuery'],
  createInitialOptions: createInitialTimeSeriesChartOptions
};

function HostTimeSeriesChartPanel(props: TimeSeriesChartProps) {
  const renderTimestamp = useContext(PersesTooltipTimestampContext);
  const interval = useContext(LogBucketIntervalContext);
  const queryResults = useMemo(
    () =>
      interval === undefined
        ? props.queryResults
        : props.queryResults.map(query =>
            query.data ? { ...query, data: logBucketChartData(query.data, interval) } : query
          ),
    [props.queryResults, interval]
  );
  const timestamp =
    interval === undefined
      ? renderTimestamp
      : (position: number) => {
          const start = Math.floor(position / interval) * interval;
          return renderTimestamp ? renderTimestamp(start) : createElement(LogBucketTimestamp, { start });
        };
  const hasBands = props.queryResults.some(query => query.data?.series.some(hasAnomalyEdge));
  return createElement(TimeSeriesChartPanel, {
    ...props,
    queryResults,
    ...(timestamp ? { renderTimestamp: timestamp } : {}),
    ...(hasBands && { transformOptions: withAnomalyBands })
  });
}

// Select only public registry metadata, not npm scripts/dependencies. Contract tests compare
// every resource field with the installed packages' official getPluginModule() results.
const timeSeriesResource = {
  kind: 'PluginModule',
  metadata: { name: timeSeriesName, version: timeSeriesVersion },
  spec: timeSeriesSpec
} as PluginModuleResource;
const logResource = {
  kind: 'PluginModule',
  metadata: { name: logName, version: logVersion },
  spec: logSpec
} as PluginModuleResource;
const statResource = {
  kind: 'PluginModule',
  metadata: { name: statName, version: statVersion },
  spec: statSpec
} as PluginModuleResource;
const gaugeResource = {
  kind: 'PluginModule',
  metadata: { name: gaugeName, version: gaugeVersion },
  spec: gaugeSpec
} as PluginModuleResource;
const tableResource = {
  kind: 'PluginModule',
  metadata: { name: tableName, version: tableVersion },
  spec: tableSpec
} as PluginModuleResource;

export const hertzBeatPersesMultiSignalPluginLoader = withCompoundPluginKeys(
  dynamicImportPluginLoader([
    {
      resource: hertzBeatSnapshotPluginModule,
      importPlugin: () => Promise.resolve(hertzBeatSnapshotPlugin)
    },
    {
      resource: timeSeriesResource,
      importPlugin: () => Promise.resolve({ TimeSeriesChart: timeSeriesRuntime })
    },
    {
      resource: logResource,
      importPlugin: () => Promise.resolve({ LogsTable })
    },
    { resource: statResource, importPlugin: () => Promise.resolve({ StatChart }) },
    { resource: gaugeResource, importPlugin: () => Promise.resolve({ GaugeChart }) },
    { resource: tableResource, importPlugin: () => Promise.resolve({ Table }) },
    {
      resource: getBarChartModule(),
      importPlugin: () => import('@perses-dev/bar-chart-plugin/lib/index.js')
    },
    {
      resource: getPieChartModule(),
      importPlugin: () => import('@perses-dev/pie-chart-plugin/lib/index.js')
    },
    {
      resource: getHistogramChartModule(),
      importPlugin: () => import('@perses-dev/histogram-chart-plugin/lib/index.js')
    },
    {
      resource: getHeatMapChartModule(),
      importPlugin: () => import('@perses-dev/heatmap-chart-plugin/lib/index.js')
    },
    {
      resource: getScatterChartModule(),
      importPlugin: () => import('@perses-dev/scatter-chart-plugin/lib/index.js')
    },
    {
      resource: getTimeSeriesTableModule(),
      importPlugin: () => import('@perses-dev/timeseries-table-plugin/lib/index.js')
    },
    {
      resource: getMarkdownModule(),
      importPlugin: () => import('@perses-dev/markdown-plugin/lib/index.js')
    },
    {
      resource: getTracingGanttChartModule(),
      importPlugin: () => import('@perses-dev/tracing-gantt-chart-plugin/lib/index.js')
    }
  ])
);
