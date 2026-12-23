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

import { describe, expect, it } from 'vitest';

import {
  buildMonitorHistoryChartOption,
  formatMonitorHistoryAxisTickLabel,
  type MonitorHistoryChartRenderInput
} from './monitor-history-chart-runtime';

type ChartOptionContract = {
  color: string[];
  tooltip: { trigger: string; confine: boolean; axisPointer: { type: string } };
  legend: { show: boolean; top: number; right: number };
  toolbox?: unknown;
  grid: { left: number; right: number; top: number; bottom: number; containLabel: boolean };
  dataZoom: Array<{
    type: string;
    zoomOnMouseWheel?: boolean;
    moveOnMouseMove?: boolean;
    moveOnMouseWheel?: boolean;
  }>;
  series: Array<{
    smooth: boolean;
    showSymbol: boolean;
    symbolSize: number;
    lineStyle: { color: string; width: number };
    areaStyle?: unknown;
  }>;
  xAxis: {
    splitNumber: number;
    min?: number;
    max?: number;
    axisTick: { show: boolean };
    axisLabel: { hideOverlap: boolean; showMinLabel: boolean; showMaxLabel: boolean };
  };
  yAxis: {
    minInterval?: number;
    splitNumber: number;
    min: number;
    max: number;
    interval: number;
    splitLine: { lineStyle: { type: string } };
    splitArea: { show: boolean };
  };
};

const colors = {
  text: '#d7dce5',
  muted: '#8d96a8',
  border: '#28303d',
  grid: '#202733',
  background: '#11151c',
  accent: '#9b5bb3',
  available: '#49aa19',
  degraded: '#d89614'
};

function chartOption(input: MonitorHistoryChartRenderInput) {
  return buildMonitorHistoryChartOption(input, colors) as unknown as ChartOptionContract;
}

describe('monitor history chart runtime', () => {
  it('keeps sparse source samples inside the applied window and sorts copies only', () => {
    const series = [
      {
        name: 'host-a',
        points: [
          [1589, 22],
          [571, 19]
        ] as [number, number][]
      }
    ];
    const option = chartOption({ title: 'Response time', unit: 'ms', timeWindow: { from: 100, to: 2100 }, series });
    expect(option.xAxis).toMatchObject({ min: 100, max: 2100 });
    expect(option.yAxis).toMatchObject({ name: 'ms' });
    expect(option.series[0]).toMatchObject({
      data: [
        [571, 19],
        [1589, 22]
      ]
    });
    expect(series[0]!.points[0]).toEqual([1589, 22]);
  });
  it('preserves every aggregate, including a single observation', () => {
    const series = ['Max', 'Min', 'Mean'].map((name, i) => ({
      name,
      points: [[1234, [30, 10, 18][i]!]] as [number, number][]
    }));
    const option = chartOption({ title: 'Duration', series, timeWindow: { from: 100, to: 2100 } });
    expect(option.xAxis).toMatchObject({ min: 100, max: 2100 });
    expect(option.legend.show).toBe(true);
    expect(option.series).toMatchObject(series.map(item => ({ name: item.name, data: item.points, showSymbol: true })));
  });
  it('uses the verified Next.js sparse time-axis labels', () => {
    const timestamp = new Date(2026, 7, 3, 23, 4).getTime();

    expect(formatMonitorHistoryAxisTickLabel(timestamp, 30 * 60 * 1000)).toBe('23:04');
    expect(formatMonitorHistoryAxisTickLabel(timestamp, 48 * 60 * 60 * 1000)).toBe('08/03 23:04');
  });

  it('uses a compact Grafana-like plot without detached toolbox or slider chrome', () => {
    const option = chartOption({
      title: 'basic.max_connections',
      series: [
        {
          name: 'origin',
          points: [
            [1, 151],
            [2, 151]
          ]
        }
      ]
    });

    expect(option.color[0]).toBe('#9b5bb3');
    expect(option.tooltip).toMatchObject({ trigger: 'axis', confine: true, axisPointer: { type: 'line' } });
    expect(option.legend.show).toBe(false);
    expect(option.toolbox).toBeUndefined();
    expect(option.grid).toMatchObject({ left: 8, right: 16, bottom: 20, containLabel: true });
    expect(option.dataZoom).toEqual([
      { type: 'inside', zoomOnMouseWheel: true, moveOnMouseMove: true, moveOnMouseWheel: false }
    ]);
    expect(option.series[0]).toMatchObject({
      smooth: false,
      showSymbol: true,
      symbolSize: 5,
      lineStyle: { color: '#9b5bb3', width: 2 }
    });
    expect(option.series[0]!.areaStyle).toBeDefined();
    expect(option.yAxis.splitArea.show).toBe(false);
    expect(option.yAxis.minInterval).toBeUndefined();
    expect(option.yAxis.splitNumber).toBe(3);
    expect(option.yAxis.splitLine.lineStyle.type).toBe('solid');
    expect(option.yAxis).toMatchObject({ min: 149, max: 153, interval: 2 });
    expect(option.xAxis).toMatchObject({
      splitNumber: 4,
      min: 1,
      max: 2,
      axisTick: { show: false },
      axisLabel: { hideOverlap: true, showMinLabel: true, showMaxLabel: false }
    });
  });

  it('uses monitor dimensions to distinguish the curves without changing their exported identities', () => {
    const series = ['/', '/boot'].map((mounted, index) => ({
      name: JSON.stringify({ mounted, hertzbeat_collector_id: 'same' }),
      points: [[1, index]] as Array<[number, number]>
    }));
    const names = series.map(line => line.name);
    const option = chartOption({ title: 'disk.used', series });
    expect(option.series).toMatchObject([{ name: '/' }, { name: '/boot' }]);
    expect(series.map(line => line.name)).toEqual(names);
  });

  it('keeps plain names and disambiguates mounts on two devices', () => {
    const series = ['CPU', '{"mounted":"/","device":"sda"}', '{"mounted":"/","device":"sdb"}'].map(name => ({
      name,
      points: [[1, 1]] as Array<[number, number]>
    }));
    const option = chartOption({ title: 'disk.used', series });
    expect(option.series).toMatchObject([{ name: 'CPU' }, { name: '/ · device=sda' }, { name: '/ · device=sdb' }]);
  });

  it('protects opaque and malformed names, including collisions with shortened dimensions', () => {
    const names = ['{missing', '{"value":7}', 'CPU', '{"device":"CPU"}'];
    const option = chartOption({ title: 'cpu', series: names.map(name => ({ name, points: [[1, 0]] })) });
    expect(option.series).toMatchObject([{ name: names[0] }, { name: names[1] }, { name: 'CPU' }, { name: 'CPU #2' }]);
  });

  it('shows a top legend and token-backed semantic colors for interval aggregates', () => {
    const option = chartOption({
      title: 'status.qps',
      series: [
        { name: 'Max', points: [[1, 10]] },
        { name: 'Min', points: [[1, 2]] },
        { name: 'Mean', points: [[1, 6]] }
      ]
    });

    expect(option.legend).toMatchObject({ show: true, top: 8, right: 12 });
    expect(option.series.map(series => series.lineStyle.color)).toEqual(['#d89614', '#49aa19', '#9b5bb3']);
  });

  it('hides symbols once a series is dense enough to read as a continuous signal', () => {
    const option = chartOption({
      title: 'status.qps',
      series: [{ name: 'origin', points: Array.from({ length: 17 }, (_, index) => [index, index]) }]
    });

    expect(option.series[0]).toMatchObject({ showSymbol: false, symbolSize: 5 });
  });
});
