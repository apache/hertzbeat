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
import { button, capture, evidence, exchange, expect, responseData, test } from './browser';
import { selectCatalogMetric } from './readback';
import type { Purchase } from './pr-orders';

type Range = { start: number; end: number };
type Chart = {
  context: Range;
  results: { frames: { schema: { labels: Record<string, string> }; data: [number, string][] }[] };
};
type Row = { traceId: string; spanId?: string; body?: string };
export type Snapshot = {
  alertId: number;
  window: Range & { anchor: number };
  identity: {
    identity: { serviceName: string; serviceNamespace: string; deploymentEnvironment: string; monitorId: number };
  };
  logs: { state: string; records: Row[] };
  traces: { state: string; traces: Row[] };
  collection: { event: { collectorId: string; outcome: string; target: string } };
};

const direct = (batch: Purchase) => batch.records.filter(r => r.environment === batch.primary);

function assertScope(url: URL, batch: Purchase, signal: string) {
  expect(url.pathname).toBe('/explore');
  const scope = { signal, serviceName: batch.checkout, serviceNamespace: batch.namespace, environment: batch.primary };
  for (const [k, v] of Object.entries(scope)) expect(url.searchParams.getAll(k), k).toEqual([v]);
  const start = Number(url.searchParams.get('start')),
    end = Number(url.searchParams.get('end'));
  expect(end - start).toBe(30 * 60_000);
  for (const order of direct(batch)) {
    expect(order.metricTimestampMs).toBeGreaterThanOrEqual(start);
    expect(order.metricTimestampMs).toBeLessThanOrEqual(end);
  }
  return { start, end };
}

async function chart(page: Page, batch: Purchase, window: Range) {
  await selectCatalogMetric(page, batch.metric);
  const r = await exchange(page, 'GET', '/api/ingestion/otlp/metrics/console', () => button(page, 'Query').click());
  const value = await responseData<Chart>(r);
  expect(value.context).toMatchObject({
    ...window,
    serviceName: batch.checkout,
    serviceNamespace: batch.namespace,
    environment: batch.primary
  });
  expect(value.results.frames).toHaveLength(1);
  const { schema, data } = value.results.frames[0];
  expect(schema.labels).toMatchObject({
    __name__: batch.metric,
    service_name: batch.checkout,
    service_namespace: batch.namespace,
    deployment_environment_name: batch.primary
  });
  const orders = direct(batch);
  const final = orders.at(-1)!;
  const expected = final.metricValue + batch.records[2].metricValue;
  const observed = data.filter(
    ([ts]) => ts >= final.metricTimestampMs && ts < batch.records[2].metricTimestampMs + 300_000
  );
  expect(observed.length).toBeGreaterThan(0);
  for (const [ts, amount] of observed) {
    expect(ts).toBeLessThanOrEqual(window.end);
    expect(Number(amount)).toBeCloseTo(expected, 7);
  }
  await expect(page.locator('[data-metric-plot]').first()).toBeVisible();
  return { data, expected, labels: schema.labels };
}

async function results(page: Page, batch: Purchase, signal: string) {
  const expected = direct(batch);
  if (signal === 'logs') {
    const rows = page.locator('[data-log-index]');
    await expect(rows).toHaveCount(5);
    const rendered = await rows.allTextContents();
    expect(rendered).toEqual([...expected].reverse().map(x => expect.stringContaining(x.body)));
    await rows.nth(3).click();
    const log = page.getByRole('dialog', { name: 'Log details' });
    await expect(log).toContainText(batch.records[2].spanId);
    await expect(log).toContainText(batch.records[2].logId!);
    return rendered;
  }
  const ids = expected.map(x => x.traceId).sort();
  const links = page.locator('a[href*="traceId="]');
  await expect(links).toHaveCount(5);
  const observed = await links.evaluateAll(anchors =>
    anchors.map(a => new URL((a as HTMLAnchorElement).href).searchParams.get('traceId'))
  );
  expect(observed.sort()).toEqual(ids);
  return observed;
}

export async function handoffs(
  page: Page,
  batch: Purchase,
  anchor: number,
  investigate: (window: Range) => Promise<void>
) {
  const links = page
    .getByRole('group')
    .filter({ has: page.getByRole('link', { name: /^Investigate:/ }) })
    .last();
  const window = { start: anchor - 900_000, end: anchor + 900_000 };
  const tabs = new Map<string, Page>();
  try {
    // A fresh 503 updates activeAt and all four links. Open this firing's links before reading slow charts.
    for (const action of ['Metrics', 'Logs', 'Traces']) {
      const link = links.getByRole('link', { name: action, exact: true });
      // A control-click can create an independent tab with no opener in Chromium.
      const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click({ modifiers: ['Control'] })]);
      tabs.set(action.toLowerCase(), tab);
    }
    await investigate(window);
    for (const [signal, tab] of tabs) {
      await test.step(
        'Compare the alert ' + signal + ' link with the firing time and the measured orders',
        async () => {
          await tab.bringToFront();
          await tab.waitForURL('**/explore?**');
          const range = assertScope(new URL(tab.url()), batch, signal);
          expect(range).toEqual(window);
          const actual = signal === 'metrics' ? await chart(tab, batch, range) : await results(tab, batch, signal);
          evidence(batch.checkout + '-alert-' + signal, { signal, range, actual });
          await capture(tab, batch.checkout + '-alert-' + signal);
        }
      );
    }
  } finally {
    await Promise.all([...tabs.values()].map(tab => tab.close()));
  }
}

export function assertSnapshot(data: Snapshot, batch: Purchase, monitorId: number, window: Range) {
  const orders = direct(batch);
  expect(data.window).toEqual({ ...window, anchor: window.start + 15 * 60_000 });
  expect(data.identity.identity).toMatchObject({
    serviceName: batch.checkout,
    serviceNamespace: batch.namespace,
    deploymentEnvironment: batch.primary,
    monitorId
  });
  expect(data.collection.event).toMatchObject({ outcome: 'FAILURE', collectorId: 'main-default-collector' });
  expect(data.logs.state).toBe('ready');
  expect(data.traces.state).toBe('ready');
  expect(data.logs.records).toHaveLength(orders.length);
  expect(data.traces.traces.map(t => t.traceId).sort()).toEqual(orders.map(t => t.traceId).sort());
  for (const order of orders)
    expect(data.logs.records.find(r => r.traceId === order.traceId)).toMatchObject({
      body: order.body,
      spanId: order.spanId,
      logRecordUid: order.logId
    });
}
