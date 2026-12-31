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
import type { Page } from '@playwright/test';
import { api, evidence, expect, test } from './browser';
import { edge, python } from './managed';
import { query, windowOf } from './readback';
import { observe, signals, startCheck, withGuide, type Scope } from './wizard';

type Order = {
  logId?: string;
  orderId: string;
  traceId: string;
  spanId: string;
  rootSpanId: string;
  httpStatus: number;
  service: string;
  serviceNamespace: string;
  environment: string;
  body: string;
  metricTimestampMs: number;
  metricValue: number;
};
export type Purchase = {
  primary: string;
  secondary: string;
  namespace: string;
  checkout: string;
  storefront: string;
  records: Order[];
  metric: string;
  start: number;
  end: number;
  go: number;
  digests: Record<string, string>;
};
export const range = (batch: Purchase) => ({
  start: String(batch.start),
  end: String(batch.end),
  timeZone: 'Asia/Seoul'
});
export function scope(batch: Purchase) {
  return {
    ...range(batch),
    serviceName: batch.checkout,
    serviceNamespace: batch.namespace,
    environment: batch.primary
  };
}
function compareOrders(expected: Order[], rows: Record<string, unknown>[], signal: string, registered?: number) {
  for (const order of expected) {
    if (signal === 'metrics') {
      const match = rows.find(row => row.greptime_timestamp === order.metricTimestampMs);
      expect(Number(match?.greptime_value)).toBeCloseTo(order.metricValue, 6);
    } else {
      const row = rows.find(r => r.trace_id === order.traceId);
      expect(row?.span_id).toBe(order.spanId);
      if (registered !== undefined)
        expect(row?.resource_attributes).toMatchObject({
          'hertzbeat.entity_id': String(registered),
          'hertzbeat.entity_type': 'service'
        });
      const attrs = row?.[signal === 'logs' ? 'log_attributes' : 'span_attributes'] as Record<string, unknown>;
      expect(attrs).toMatchObject({
        'demo.order.id': order.orderId,
        'http.response.status_code': order.httpStatus,
        'http.route': '/checkout'
      });
      if (signal === 'logs') {
        expect(row?.body).toBe(order.body);
        order.logId = String(attrs['log.record.uid']);
        expect(order.logId).toMatch(/^[0-9a-f]{32}$/);
      } else expect(row?.span_name).toBe('POST /checkout');
    }
  }
}

export async function purchase(
  page: Page,
  tag: string,
  register?: (first: Purchase) => Promise<number>,
  afterReadback?: (service: Scope) => Promise<void>
): Promise<Purchase> {
  let batch: Purchase | undefined;
  await withGuide(page, tag, { id: 'hertzbeat_hybrid_collector', supported: signals }, async s => {
    const collector = edge(s);
    try {
      await collector.start();
      let registered: number | undefined;
      if (register) {
        await startCheck(s);
        const first = await python<Purchase>('orders', s.service);
        await observe(s, signals);
        evidence(tag + '-unregistered', first);
        registered = await register(first);
      }
      await startCheck(s);
      batch =
        await test.step('Record seven loopback purchases including a real HTTP 503 and send all three signals to the Java child', async () => {
          const sample = await python<Purchase>('orders', s.service);
          expect(sample.records).toHaveLength(7);
          expect(sample.records.map(x => x.httpStatus)).toEqual([200, 200, 503, 200, 200, 200, 200]);
          expect(new Set(sample.records.map(x => x.traceId)).size).toBe(7);
          expect(sample.checkout).toBe(tag);
          expect(sample.namespace).toBe(s.service.namespace);
          expect(sample.primary).toBe(s.service.environment);
          expect(sample.go).toBeGreaterThan(1);
          evidence(tag + '-orders', sample);
          return sample;
        });
      const data = batch;
      await test.step('Compare the scoped SQL rows with measured durations, HTTP result, trace IDs and span IDs', async () => {
        const observed = await observe(s, signals);
        evidence(tag + '-orders-receipt', {
          context: observed.context,
          detectedAt: observed.detectedAt,
          signals: observed.signals
        });
        const expected = data.records.filter(r => r.environment === data.primary);
        expect(expected).toHaveLength(5);
        const time = windowOf(observed);
        for (const signal of signals) {
          const sample = signal === 'metrics' ? { signal, metric: data.metric } : { signal };
          const result = await query(s.service, time, sample);
          evidence(tag + '-orders-' + signal, { service: s.service, time, signal, ...result });
          expect(result.rows, signal).toHaveLength(expected.length);
          compareOrders(expected, result.rows, signal, registered);
        }
        const params = new URLSearchParams({
          ...scope(data),
          traceId: data.records[2].traceId,
          spanId: data.records[2].spanId,
          pageIndex: '0',
          pageSize: '100'
        });
        const logs = await api<{ content: { traceId: string; spanId: string }[] }>(
          page,
          '/api/logs/list?' + params.toString()
        );
        expect(logs.content).toHaveLength(1);
        expect(logs.content[0]).toMatchObject({ logRecordUid: data.records[2].logId, body: data.records[2].body });
        expect(logs.content[0]).toMatchObject({ traceId: data.records[2].traceId, spanId: data.records[2].spanId });
        evidence(tag + '-scoped-orders', data);
      });
      if (afterReadback) await afterReadback(s.service);
    } finally {
      await collector.stop();
    }
  });
  if (!batch) throw new Error('Missing order evidence');
  return batch;
}
