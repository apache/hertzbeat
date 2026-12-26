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

import { useMemo, useRef } from 'react';
import { EChart, enableDataZoom, useChartsContext } from '@perses-dev/components';
import type { TimeSeriesData } from '@perses-dev/spec';
import type { CustomSeriesRenderItemAPI } from 'echarts';
import type { ECharts } from 'echarts/core';
import type { ExactTimeWindow } from '@/shared/query-context';
import { formatShortLocalTimeRange } from '@/shared/time';

export type LogVolumeOptions = { intervalMs: number; timeZone?: string | undefined };

type Props = LogVolumeOptions & {
  title: string;
  data: TimeSeriesData;
  timeWindow: ExactTimeWindow;
  countAxisMax?: number | undefined;
  onTimeWindowChange?: ((window: ExactTimeWindow) => void) | undefined;
  timeWindowChangeEnabled?: boolean | undefined;
};

export function LogVolumePlot(props: Props) {
  const { chartsTheme } = useChartsContext();
  const chart = useRef<ECharts>();
  const { timeWindow, intervalMs, timeZone, data, countAxisMax, title, onTimeWindowChange } = props;
  const canZoom = props.timeWindowChangeEnabled !== false && !!onTimeWindowChange;
  const { from, to } = timeWindow;
  // Perses resets the active brush when a new formatter or renderer makes an equivalent option unequal.
  const presentation = useMemo(() => {
    const peak = Math.max(1, countAxisMax ?? 1);
    return {
      animation: false,
      grid: { top: 5, bottom: 3, left: 12, right: 12, containLabel: true },
      xAxis: volumeTimeAxis({ from, to }, timeZone, intervalMs),
      yAxis: {
        type: 'value',
        min: 0,
        max: peak,
        interval: peak
      },
      tooltip: {
        trigger: 'item',
        confine: true,
        renderMode: 'richText',
        formatter: ({ value: [from, to, count] }: { value: [number, number, number] }) =>
          formatShortLocalTimeRange(from, to, { timeZone }) + '\n' + title + '  ' + count.toLocaleString()
      },
      ...(canZoom && { toolbox: { feature: { dataZoom: { icon: null, yAxisIndex: 'none' } } } })
    };
  }, [countAxisMax, intervalMs, from, to, timeZone, title, canZoom]);
  const option = useMemo(
    () => ({ ...presentation, series: [volumeSeries(data, { from, to }, intervalMs, title)] }),
    [presentation, data, from, to, intervalMs, title]
  );
  return (
    <EChart
      option={option}
      theme={chartsTheme.echartsTheme}
      style={{ width: '100%', height: '100%' }}
      _instance={chart}
      {...(canZoom && { onChartInitialized: enableDataZoom })}
      onEvents={{
        finished: () => {
          if (canZoom && chart.current) enableDataZoom(chart.current);
        },
        datazoom: ({ batch }) => {
          if (canZoom) {
            const selection = batch?.[0];
            const range = zoomSelection(timeWindow, selection?.startValue, selection?.endValue);
            if (range) onTimeWindowChange(range);
          }
        }
      }}
    />
  );
}

function zoomSelection(window: ExactTimeWindow, start?: number, end?: number) {
  if (start === undefined || end === undefined || !Number.isFinite(start) || !Number.isFinite(end)) return;
  const from = Math.max(window.from, Math.round(start));
  const to = Math.min(window.to, Math.round(end));
  if (from < to && (from > window.from || to < window.to)) return { from, to };
}

function volumeTimeAxis(window: Props['timeWindow'], timeZone: Props['timeZone'], interval: number) {
  const ticks = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
    ...(interval < 60_000 && { second: '2-digit' }),
    ...(window.to - window.from >= 86_400_000 && { month: '2-digit', day: '2-digit' })
  });
  return {
    type: 'time',
    min: window.from,
    max: window.to,
    minInterval: interval,
    splitLine: { show: false },
    axisLabel: {
      formatter: (time: number) => ticks.format(time),
      hideOverlap: true,
      alignMinLabel: 'left',
      alignMaxLabel: 'right'
    }
  };
}

function volumeSeries(data: Props['data'], window: Props['timeWindow'], interval: number, name: string) {
  const values = (data.series[0]?.values ?? []).flatMap(([start, count]) => {
    const left = Math.max(start, window.from);
    const right = Math.min(start + interval, window.to);
    // Queries include their end timestamp; adjacent buckets are half-open.
    if (count == null || start > window.to || start + interval <= window.from) return [];
    return [[left, right, count]];
  });
  return {
    type: 'custom',
    name,
    clip: true,
    encode: { x: [0, 1], y: 2 },
    data: values,
    renderItem: renderVolumeBar
  };
}

function renderVolumeBar(_params: unknown, api: CustomSeriesRenderItemAPI) {
  const [left, bottom] = api.coord([api.value(0), 0]) as [number, number];
  const [right, top] = api.coord([api.value(1), api.value(2)]) as [number, number];
  const gap = (right - left) / 8;
  const color = api.visual('color');
  return {
    type: 'rect',
    shape: { x: left + gap / 2, y: top, width: right - left - gap, height: bottom - top },
    style: { fill: color, stroke: color, lineWidth: 1 }
  };
}
