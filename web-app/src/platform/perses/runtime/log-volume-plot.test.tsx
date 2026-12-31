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

import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { LogVolumePlot } from './log-volume-plot';

type Bucket = [number, number, number];
type ChartProps = {
  theme?: unknown;
  option: {
    xAxis: { axisLabel: { formatter: (time: number) => string } };
    series: [{ data: Bucket[] }];
    tooltip: { formatter: (item: { value: Bucket }) => string };
    toolbox?: unknown;
  };
  onEvents: { datazoom: (event: { batch: { startValue?: number; endValue?: number }[] }) => void };
};
const { chart, echartsTheme } = vi.hoisted(() => ({
  chart: vi.fn<(props: ChartProps) => null>(() => null),
  echartsTheme: { color: ['#49505b'] }
}));
vi.mock('@perses-dev/components', () => ({
  EChart: chart,
  enableDataZoom: vi.fn(),
  useChartsContext: () => ({ chartsTheme: { echartsTheme } })
}));
afterEach(cleanup);

const start = Date.UTC(2026, 11, 1, 7, 21);
const props: ComponentProps<typeof LogVolumePlot> = {
  title: 'Log volume',
  timeWindow: { from: start + 3000, to: start + 165000 },
  intervalMs: 60000,
  timeZone: 'UTC',
  countAxisMax: 6,
  data: {
    series: [
      {
        name: 'log-count',
        values: [
          [start - 60000, 2],
          [start, 0],
          [start + 60000, null],
          [start + 120000, 6]
        ]
      }
    ]
  }
};

it('draws only returned intervals, clips their edges and preserves a reported zero and the selected timezone', () => {
  render(<LogVolumePlot {...props} />);
  expect(chart.mock.lastCall![0].theme).toBe(echartsTheme);
  const { option } = chart.mock.lastCall![0];
  expect(option.series[0].data).toEqual([
    [props.timeWindow.from, start + 60000, 0],
    [start + 120000, props.timeWindow.to, 6]
  ]);
  expect(option.xAxis.axisLabel.formatter(start)).toBe('07:21');
  expect(option.tooltip.formatter({ value: option.series[0].data[0]! })).toMatch(/UTC[\s\S]+Log volume\s+0/);
  expect(option.toolbox).toBeUndefined();
});

it('applies a complete selected range to the host only while time selection is enabled', () => {
  const change = vi.fn();
  const { rerender } = render(<LogVolumePlot {...props} onTimeWindowChange={change} />);
  const event = { batch: [{ startValue: start + 10001, endValue: start + 90002 }] };
  const { onEvents } = chart.mock.lastCall![0];
  onEvents.datazoom({ batch: [] });
  onEvents.datazoom({ batch: [{ startValue: start + 10001 }] });
  onEvents.datazoom({ batch: [{ startValue: Number.NaN, endValue: start + 10001 }] });
  onEvents.datazoom({ batch: [{ startValue: start + 10001, endValue: start + 10000 }] });
  onEvents.datazoom(event);
  expect(change).toHaveBeenCalledExactlyOnceWith({ from: start + 10001, to: start + 90002 });
  rerender(<LogVolumePlot {...props} onTimeWindowChange={change} timeWindowChangeEnabled={false} />);
  chart.mock.lastCall![0].onEvents.datazoom(event);
  expect(change).toHaveBeenCalledTimes(1);
});

it('keeps a returned bucket starting exactly at the inclusive window end', () => {
  const end = start + 120000;
  render(<LogVolumePlot {...props} timeWindow={{ from: start, to: end }} />);
  expect(chart.mock.lastCall![0].option.series[0].data).toEqual([
    [start, start + 60000, 0],
    [end, end, 6]
  ]);
});

it('preserves an active zoom across equivalent log data and still updates changed buckets', () => {
  const previous = vi.fn();
  const current = vi.fn();
  const { rerender } = render(<LogVolumePlot {...props} onTimeWindowChange={previous} />);
  const { option } = chart.mock.lastCall![0];
  const next = structuredClone(props);
  rerender(<LogVolumePlot {...next} onTimeWindowChange={current} />);
  const updated = chart.mock.lastCall![0];
  // Perses replaces the option and discards the active brush on any deep difference, including callbacks.
  expect(updated.option).toEqual(option);
  const range = { startValue: start + 10001, endValue: start + 90002 };
  updated.onEvents.datazoom({ batch: [range] });
  expect(current).toHaveBeenCalledExactlyOnceWith({ from: range.startValue, to: range.endValue });
  expect(previous).not.toHaveBeenCalled();

  const changed = structuredClone(next);
  changed.data.series[0]!.values[1] = [start, 3];
  rerender(<LogVolumePlot {...changed} onTimeWindowChange={current} />);
  expect(chart.mock.lastCall![0].option.series[0].data[0]).toEqual([props.timeWindow.from, start + 60000, 3]);
});

it('refreshes log labels and bucket boundaries for a different display and time window', () => {
  const { rerender } = render(<LogVolumePlot {...props} />);
  const window = { from: start + 10000, to: start + 150000 };
  rerender(<LogVolumePlot {...props} timeWindow={window} intervalMs={300000} title="Events" timeZone="Asia/Seoul" />);
  const { option } = chart.mock.lastCall![0];
  expect(option.xAxis).toMatchObject({ min: window.from, max: window.to, minInterval: 300000 });
  expect(option.xAxis.axisLabel.formatter(start)).toBe('16:21');
  expect(option.tooltip.formatter({ value: [window.from, window.to, 2] })).toMatch(/GMT\+9[\s\S]+Events\s+2/);
  expect(option.series[0].data[0]).toEqual([window.from, window.to, 2]);
});
