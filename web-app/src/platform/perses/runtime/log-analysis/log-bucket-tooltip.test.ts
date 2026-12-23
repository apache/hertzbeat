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

import { helper, type ECharts } from 'echarts/core';
import { getNearbySeriesData } from '@perses-dev/components/dist/TimeSeriesTooltip/nearby-series';
import { expect, it, vi } from 'vitest';

it('inspects the painted bar when a neighboring empty bucket is closer to the pointer', () => {
  const host = document.createElement('div');
  const canvas = document.createElement('canvas');
  host.appendChild(document.createElement('div')).appendChild(canvas);
  const target = { type: 'rect' };
  Object.assign(helper.getECData(target as never), { seriesIndex: 1, dataIndex: 0 });
  const axis = { scale: { type: 'interval', _interval: 1 } };
  const chart = {
    _model: { getComponent: () => ({ axis }) },
    containPixel: () => true,
    convertFromPixel: () => [1000, 2],
    convertToPixel: (_: unknown, values: number[]) => values,
    getModel: () => ({ getSeriesByIndex: () => ({ getData: () => ({ getRawIndex: () => 1 }) }) }),
    getZr: () => ({ handler: { findHover: () => ({ target }) } }),
    dispatchAction: vi.fn(),
    getDom: () => host
  };
  const nearby = getNearbySeriesData({
    chart: chart as unknown as ECharts,
    data: [
      {
        name: 'left',
        values: [
          [1000, null],
          [2000, null]
        ]
      },
      {
        name: 'right',
        values: [
          [1000, null],
          [2000, 10]
        ]
      }
    ],
    seriesMapping: [
      { type: 'bar', name: 'left', id: 'left' },
      { type: 'bar', name: 'right', id: 'right' }
    ],
    mousePos: { target: canvas, page: { x: 4, y: 2 }, client: { x: 4, y: 2 }, plotCanvas: { x: 4, y: 2 } },
    pinnedPos: null
  });
  expect(nearby).toEqual([expect.objectContaining({ seriesName: 'right', date: 2000, y: 10, datumIdx: 1 })]);
});
