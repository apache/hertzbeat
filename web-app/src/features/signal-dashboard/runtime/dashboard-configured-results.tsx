/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { dashboardLogDisplay, dashboardTraceDisplay } from '../model/dashboard-table-display';
import { DashboardRowTools } from './dashboard-row-tools';
import type { TFunction } from 'i18next';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import {
  compositionSeries,
  loadDashboardSnapshot,
  metricDisplayData,
  toPersesTimeSeriesData,
  toPersesTraceSearchData,
  toPersesLogData
} from '@/platform/perses';
import type { DashboardPanelRuntimeProps } from '../model/dashboard-panel-runtime-model';
import type { useDashboardPanelQuery } from './use-dashboard-panel-query';

const Snapshot = lazy(loadDashboardSnapshot);
type Row = NonNullable<ReturnType<typeof useDashboardPanelQuery>['result']['data']>;

export function DashboardConfiguredResults({ props, row }: { props: DashboardPanelRuntimeProps; row: Row }) {
  const { t } = useTranslation();
  const { panel, messages, timeWindow, rowAccess } = props;
  const sample = tableSample(row, props);
  if (!sample) return <p role="alert">{messages.failures['perses.query.invalid']}</p>;
  if (!sample.count) return <p role="status">{messages.empty}</p>;
  const coverage = row.outcome.state === 'ready' ? row.outcome.truncated : false;
  return (
    <div className={props.className}>
      <Suspense fallback={<p role="status">{messages.loading}</p>}>
        <Snapshot
          key={JSON.stringify([rowAccess, panel.spec.plugin, props.refreshRevision])}
          definition={panel}
          samples={[sample.data]}
          table={projectTable(props, row, t)}
          timeWindow={timeWindow}
          rowTools={rows => <DashboardRowTools key={JSON.stringify(rows)} selection={rows} props={props} />}
        />
        {coverage && <span role="status">{coverage === true ? messages.truncated : messages.truncationUnknown}</span>}
      </Suspense>
    </div>
  );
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

function tableSample(row: Row, props: DashboardPanelRuntimeProps) {
  if (row.outcome.state !== 'ready') return;
  const window = props.timeWindow;
  switch (row.kind) {
    case 'logs':
    case 'calculated-logs':
      return {
        data: {
          logs: toPersesLogData(
            row.outcome.data,
            window,
            row.kind === 'calculated-logs' || row.query.logSort ? 'preserve' : row.query.sort
          )
        },
        count: row.outcome.data.rows.length
      };
    case 'trace-table':
      return {
        data: toPersesTraceSearchData(row.outcome.data, row.outcome.truncated === true),
        count: row.outcome.data.rows.length
      };
    case 'metrics':
    case 'metric-composition': {
      const series =
        row.kind === 'metrics'
          ? row.outcome.data.series
          : metricDisplayData(compositionSeries(row.outcome.data), window).series;
      const data = toPersesTimeSeriesData(series, window);
      for (const entry of data.series) entry.labels = { series: entry.formattedName ?? entry.name, ...entry.labels };
      return { data, count: series.length };
    }
    default:
      return;
  }
}
