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

import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { EChart } from '@perses-dev/components';
import NativeHistogramPlot from './native-histogram-plot';

vi.mock('@perses-dev/components', () => ({
  EChart: vi.fn(() => null),
  useTimeZone: () => ({ formatWithUserTimeZone: (d: Date) => String(d.getTime()) })
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('plots the latest interval and keeps missing buckets distinct from zero over time', () => {
  const high = { rule: 0, lower: '0', upper: '2', count: 5 };
  const low = { rule: 1, lower: '-Inf', upper: '0', count: 0 };
  const samples = [
    { timestamp: 2001, histogram: { count: 5, sum: '7', buckets: [high, low] } },
    { timestamp: 2000, histogram: { count: 1, sum: '1', buckets: [{ ...high, count: 1 }] } }
  ];
  const result = render(<NativeHistogramPlot mode="histogram" samples={samples} />);
  expect(vi.mocked(EChart).mock.lastCall?.[0].option).toMatchObject({
    xAxis: { data: ['(0, 2]', '[-Inf, 0)'] },
    series: [{ type: 'bar', data: [5, 0] }]
  });
  result.rerender(<NativeHistogramPlot mode="heatmap" samples={samples} />);
  expect(vi.mocked(EChart).mock.lastCall?.[0].option).toMatchObject({
    xAxis: { data: ['2000', '2001'] },
    yAxis: { data: ['[-Inf, 0)', '(0, 2]'] },
    series: [
      {
        type: 'heatmap',
        data: [
          [0, 1, 1],
          [1, 1, 5],
          [1, 0, 0]
        ]
      }
    ]
  });
  expect(samples.map(s => s.timestamp)).toEqual([2001, 2000]);
});
