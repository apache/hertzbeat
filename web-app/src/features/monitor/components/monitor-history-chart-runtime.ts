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
  buildTimeSeriesChartOption,
  createTimeSeriesChart,
  formatTimeSeriesAxisTickLabel,
  type TimeSeriesChartRenderInput,
  type TimeSeriesChartRuntime
} from '@/shared/time-series-chart/time-series-chart-runtime';

import { monitorHistoryLegends } from '../model/monitor-history-legend';

export type MonitorHistoryChartRuntime = Omit<TimeSeriesChartRuntime, 'update'> & {
  update: (input: MonitorHistoryChartRenderInput) => void;
};
export type MonitorHistoryChartRenderInput = Omit<TimeSeriesChartRenderInput, 'presentation'>;
export const createMonitorHistoryChart = (element: HTMLDivElement, input: MonitorHistoryChartRenderInput) => {
  const runtime = createTimeSeriesChart(element, monitorHistoryInput(input));
  return {
    update: (next: MonitorHistoryChartRenderInput) => runtime.update(monitorHistoryInput(next)),
    exportPng: runtime.exportPng,
    dispose: runtime.dispose
  };
};
export const buildMonitorHistoryChartOption = (
  input: MonitorHistoryChartRenderInput,
  colors: Parameters<typeof buildTimeSeriesChartOption>[1]
) => buildTimeSeriesChartOption(monitorHistoryInput(input), colors);
export const formatMonitorHistoryAxisTickLabel = formatTimeSeriesAxisTickLabel;

function monitorHistoryInput(input: MonitorHistoryChartRenderInput): TimeSeriesChartRenderInput {
  const names = monitorHistoryLegends(input.series);
  return {
    ...input,
    series: input.series.map((line, index) => ({
      ...line,
      name: names[index]!,
      points: [...line.points].sort(([a], [b]) => a - b)
    })),
    presentation: 'monitor-history'
  };
}
