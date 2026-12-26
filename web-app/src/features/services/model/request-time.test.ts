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
import { requestTimeView, requestTimeSchema } from './request-time';

const part = (service: string, resource: string, totalMs: number, namespace = 'west') => ({
  service,
  resource,
  totalMs,
  namespace,
  environment: 'test'
});
const data = {
  requests: 6,
  sampled: 5,
  measured: 3,
  limitSkipped: 1,
  bucketWidthMs: 10,
  buckets: [
    {
      start: 0,
      measured: 2,
      parts: [
        part('api', 'charge', 60),
        part('stock', 'reserve', 30),
        part('stock', 'decode', 20),
        part('bank', 'auth', 30)
      ]
    },
    { start: 20, measured: 1, parts: [part('api', 'health', 10, 'east')] }
  ]
};
const window = { from: 0, to: 29 };
const labels = { unnamed: 'Unnamed operation', other: 'Other' };

describe('sampled request execution time', () => {
  it('weights by the measured request population and keeps unobserved intervals empty', () => {
    const view = requestTimeView(data, window, 'average', 'service', labels);
    expect(view.total).toBe(50);
    expect(view.rows.map(row => row.value)).toEqual([20, 50 / 3, 10, 10 / 3]);
    expect(view.series[0]?.points.map(point => point.value)).toEqual([30, null, 0]);
    expect(view.rows.filter(row => row.name === 'api')).toHaveLength(2);
  });

  it('separates resources within one service and keeps percentages scoped to each period', () => {
    const total = requestTimeView(data, window, 'total', 'resource', labels);
    expect(total.total).toBe(150);
    expect(total.rows.map(row => row.value)).toEqual([60, 30, 30, 20, 10]);
    const share = requestTimeView(data, window, 'share', 'service', labels);
    expect(share.rows[0]?.value).toBe(40);
    expect(share.series[0]?.points[0]?.value).toBeCloseTo((100 * 60) / 140);
    expect(share.series[3]?.points[2]?.value).toBe(100);
  });

  it('conserves the long tail and distinguishes zero duration from an undefined percentage', () => {
    const parts = Array.from({ length: 9 }, (_, i) => part('s' + i, 'op', i));
    const many = { ...data, measured: 1, buckets: [{ start: 0, measured: 1, parts }] };
    const view = requestTimeView(many, window, 'total', 'service', labels);
    expect(view.rows).toHaveLength(9);
    expect(view.series.at(-1)).toMatchObject({
      name: 'Other',
      points: [
        { timestamp: 0, value: 3 },
        { timestamp: 10, value: null },
        { timestamp: 20, value: null }
      ]
    });
    const zero = { ...many, buckets: [{ start: 0, measured: 1, parts: [part('zero', 'op', 0)] }] };
    expect(requestTimeView(zero, window, 'average', 'service', labels).total).toBe(0);
    expect(requestTimeView(zero, window, 'share', 'service', labels).total).toBeNull();
    expect(requestTimeSchema.safeParse({ ...data, measured: 4 }).success).toBe(false);
  });
});
