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
import { receiptMetricName } from './instrumentation-receipt-metric';

const scope = {
  serviceName: 'orders',
  serviceNamespace: 'shop',
  environment: 'staging',
  collectorId: 'worker',
  start: 1000,
  end: 2000,
  instance: 'worker-3',
  endpoint: '/orders/{id}'
};
const item = { metricName: 'gen', lastSampleAt: 1876 };
const inventory = { context: scope, truncated: false, items: [item] };

describe('receipt metric', () => {
  it('requires the actual latest sample of a unique metric from the full scope', () => {
    expect(receiptMetricName(scope, 1876, inventory)).toBe('gen');
    expect(receiptMetricName(scope, 1875, inventory)).toBeUndefined();
    expect(receiptMetricName(scope, 1876, { ...inventory, truncated: true })).toBeUndefined();
    expect(
      receiptMetricName(scope, 1876, { ...inventory, items: [item, { ...item, metricName: 'other' }] })
    ).toBeUndefined();
    expect(
      receiptMetricName(scope, 1876, { ...inventory, items: [{ ...item, metricName: 'bad{a="b"}' }] })
    ).toBeUndefined();
    expect(receiptMetricName(scope, 1876, { ...inventory, context: null })).toBeUndefined();
  });

  it.each([0, 1, 100])('keeps every metric selectable when network samples arrive %i ms after CPU', skew => {
    const cpu = { metricName: 'system_cpu_logical_count', lastSampleAt: 1876 - skew };
    const memory = { metricName: 'system_memory_usage_bytes', lastSampleAt: 1875 };
    const latest = { metricName: 'system_network_connections', lastSampleAt: 1876 };
    for (const items of [
      [cpu, memory, latest],
      [latest, memory, cpu]
    ]) {
      expect(receiptMetricName(scope, 1876, { ...inventory, items })).toBeUndefined();
    }
  });

  it('does not invent a query while a metric name or its sample time is missing', () => {
    expect(receiptMetricName(scope, 1876, { ...inventory, items: [] })).toBeUndefined();
    expect(receiptMetricName(scope, 1876, { ...inventory, items: [{ metricName: 'gen' }] })).toBeUndefined();
  });

  it.each(Object.keys(scope))('declines a mismatched inventory %s', key => {
    expect(receiptMetricName(scope, 1876, { ...inventory, context: { ...scope, [key]: null } })).toBeUndefined();
  });
});
