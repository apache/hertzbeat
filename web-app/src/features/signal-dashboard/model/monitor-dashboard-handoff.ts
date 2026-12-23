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

import type { DashboardPanelHandoff } from '@/shared/navigation/signal-dashboard-paths';
import { buildMonitorDetailPath } from '@/shared/navigation/app-paths';
import type { InvestigationTimeWindow } from '@/shared/query-context';
import { dashboardGrids } from '@/platform/perses';
import { blankDashboard, placeDashboardPanel } from './signal-dashboard-authoring';
import { newDashboardPanel } from './signal-dashboard-panels';

export const monitorDashboardPanelLimit = 24;
type MonitorInput = { id: number; app: string };
type MetricInput = { group: string; field: string; dimension?: string };

export function monitorDashboardBatchHandoff(
  monitor: MonitorInput,
  metrics: Array<MetricInput & { title: string }>,
  title: string,
  window: InvestigationTimeWindow
): DashboardPanelHandoff {
  if (!metrics.length || metrics.length > monitorDashboardPanelLimit) throw new Error('Invalid monitor panel count');
  const document = blankDashboard(crypto.randomUUID(), title.slice(0, 255));
  metrics.forEach((metric, index) =>
    addMonitorPanel(document, monitor, metric, index ? 'monitor-' + index : 'monitor')
  );
  const { from, to, timeZone } = window;
  document.spec.timezone = timeZone;
  return {
    version: 1,
    document,
    timeWindow: { from, to },
    returnTo:
      buildMonitorDetailPath(monitor.id) +
      '?' +
      new URLSearchParams({ start: String(from), end: String(to), timeZone }).toString()
  };
}

function addMonitorPanel(
  document: ReturnType<typeof blankDashboard>,
  monitor: MonitorInput,
  metric: MetricInput & { title: string },
  id: string
) {
  const items = dashboardGrids(document.spec.layouts)[0]!.items;
  const panel = newDashboardPanel('TimeSeriesChart', metric.title.slice(0, 255));
  items.push(placeDashboardPanel(items, id, 12, 6));
  document.spec.panels[id] = panel;
  panel.spec.queries[0].spec.plugin.spec.query = {
    signal: 'metrics',
    queryKind: 'time-series',
    metric: {
      name: metric.field,
      monitor: {
        mode: 'fixed',
        ids: [monitor.id],
        app: monitor.app,
        group: metric.group,
        ...(metric.dimension ? { dimension: metric.dimension } : {})
      }
    }
  };
}
