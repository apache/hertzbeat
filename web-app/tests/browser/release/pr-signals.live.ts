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
import { purchase, scope, type Purchase } from './pr-orders';
import { checkHttpStatus } from './pr-http-status';
import { checkMetricCell, selectCatalogMetric } from './readback';

function assertLocation(link: string, spec: Record<string, string>) {
  const uri = new URL(link);
  expect(uri.pathname).toBe('/explore');
  for (const [key, value] of Object.entries(spec)) expect(uri.searchParams.getAll(key), key).toEqual([value]);
  return uri;
}

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

type Chart = {
  context: { serviceName: string; serviceNamespace: string; environment: string; start: number; end: number };
  results: {
    frames: {
      schema: { labels: Record<string, string>; fields: { name: string; unit?: string }[] };
      data: [number, string][];
    }[];
  };
};

function compareFrame(frame: Chart, batch: Purchase, oneSecond: boolean) {
  const { checkout, primary, namespace, metric, start, end } = batch;
  expect(frame.context).toMatchObject({
    start,
    end,
    serviceName: checkout,
    serviceNamespace: namespace,
    environment: primary
  });
  expect(frame.results.frames).toHaveLength(1);
  const { schema, data } = frame.results.frames[0];
  expect(schema.labels).toMatchObject({
    __name__: metric,
    service_name: checkout,
    service_namespace: namespace,
    deployment_environment_name: primary
  });
  expect(schema.fields[1].unit).toBe('ms');
  const source = batch.records.filter(r => r.environment === primary);
  // PromQL sums the most recent observation from each response code at every evaluation timestamp.
  const expected: number[] = [];
  if (oneSecond) {
    for (let ts = start; ts <= end; ts += 1000) if (ts >= source[0].metricTimestampMs) expected.push(ts);
  } else expected.push(end);
  expect(data.map(([ts]) => ts)).toEqual(expected);
  for (const [ts, actual] of data) {
    const latest = new Map<number, number>();
    for (const row of source) if (row.metricTimestampMs <= ts) latest.set(row.httpStatus, row.metricValue);
    expect(Number(actual)).toBeCloseTo(
      [...latest.values()].reduce((a, b) => a + b, 0),
      7
    );
  }
  return data;
}

async function inspectChart(page: Page, batch: Purchase, original: string) {
  const settings = scope(batch),
    tag = batch.checkout;

  const table = page.getByRole('tab', { name: 'Data', exact: true });
  const samples = page.getByRole('table', { name: 'Samples', exact: true }).locator('tbody tr');
  const path = '/api/ingestion/otlp/metrics/console';
  await test.step('Check default short window, explicit one-second points and copied chart state', async () => {
    await button(page, 'Open metrics').click();
    await selectCatalogMetric(page, batch.metric);
    const initial = await responseData<Chart>(await exchange(page, 'GET', path, () => button(page, 'Query').click()));
    compareFrame(initial, batch, false);
    await table.click();
    await expect(samples).toHaveCount(1);
    await button(page, 'Query a options').click();
    const step = page.getByLabel('a Step (seconds)', { exact: true });
    await step.click();
    await page.keyboard.type('1');
    await step.blur();
    await expect(step).toHaveValue('1');
    const response = await exchange(page, 'GET', path, () => button(page, 'Query').click());
    const params = new URL(response.url()).searchParams;
    expect(params.get('step')).toBe('1');
    expect(params.get('query')).toBe(batch.metric);
    const series = await responseData<Chart>(response);
    const points = compareFrame(series, batch, true);
    await expect(samples).toHaveCount(points.length);
    const cells = [];
    for (const [index, [at, value]] of [...points].reverse().entries()) {
      const row = samples.nth(index);
      await expect(row).toContainText('GMT+9');
      await expect(row.locator('time')).toHaveAttribute('datetime', new Date(at).toISOString());
      const cell = await checkMetricCell(row.getByRole('cell').nth(2), Number(value), 'ms');
      cells.push({ at, ...cell });
    }
    await button(page, 'My View').click();
    await button(page, 'Copy view link').click();
    await page.getByRole('menuitem', { name: 'Copy exact-window link', exact: true }).click();
    const link = assertLocation(await clipboard(page), {
      ...settings,
      signal: 'metrics',
      step: '1',
      query: batch.metric
    });
    expect(link.origin).toBe(new URL(original).origin);
    expect(JSON.parse(link.searchParams.get('metricView')!)).toMatchObject({ mode: 'table' });
    const plan = JSON.parse(link.searchParams.get('metricPlan')!) as { queries: unknown[] };
    expect(plan.queries[0]).toMatchObject({ metric: batch.metric, step: '1' });
    evidence(tag + '-chart', { initial, series, cells, link: link.pathname + link.search });
    await capture(page, tag + '-metrics');
    await page.getByRole('tab', { name: 'Chart', exact: true }).click();
    await expect(page.locator('[data-metric-plot] canvas').first()).toBeVisible();
  });
}

async function inspectFallback(page: Page, tag: string, source: string) {
  const detail = page.getByRole('dialog', { name: 'Log details' });
  const buttonCopy = button(detail, 'Copy log');
  const status = detail.getByRole('status', { name: 'Copy status' });
  const expected = JSON.parse(source) as { traceId: string; spanId: string; logRecordUid: string; body: string };
  await test.step('Use Chromium copy events when the asynchronous writer is absent and reject a blocked write', async () => {
    await page.evaluate(async text => {
      await navigator.clipboard.writeText(text);
      Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: undefined });
      // Prevent the first write at the document boundary. Leave the second trusted gesture unmodified.
      document.addEventListener(
        'copy',
        event => {
          event.preventDefault();
          event.stopImmediatePropagation();
        },
        { capture: true, once: true }
      );
    }, tag);
    try {
      await buttonCopy.click();
      await expect(status).toHaveText('Log could not be copied');
      expect(await clipboard(page)).not.toBe(source);
      await buttonCopy.click();
      await expect(status).toHaveText('Log copied');
      const actual = await clipboard(page);
      expect(actual).toBe(source);
      evidence(tag + '-clipboard', {
        blocked: true,
        traceId: expected.traceId,
        spanId: expected.spanId,
        logRecordUid: expected.logRecordUid,
        body: expected.body
      });
    } finally {
      await page.evaluate(() => Reflect.deleteProperty(navigator.clipboard, 'writeText'));
    }
  });
}
test('Investigations • order, exact log and span, scoped metrics', { tag: '@signal-route' }, async ({ page, tag }) => {
  test.setTimeout(240_000);
  const batch = await purchase(page, tag);
  const failure = batch.records[2];
  const { traceId, spanId, body, logId } = failure;
  const settings = scope(batch);
  const query = new URLSearchParams({
    signal: 'logs',
    hideNoise: 'true',
    hideInternal: 'true',
    searchSyntax: 'structured-v1',
    ...settings
  });
  const rows = page.locator('[data-log-index]');
  const detail = page.getByRole('dialog', { name: 'Log details' });
  const exactSpan = page.locator('[data-trace-selected-identity]');
  const checkLog = async () => {
    await expect(detail).toContainText(body);
    await expect(detail).toContainText(spanId);
    await expect(detail).toContainText(traceId);
    await expect(detail).toContainText(logId!);
    await expect(rows.nth(3)).toHaveAttribute('aria-selected', 'true');
  };
  await test.step('Query only primary orders and select the fourth row by keyboard', async () => {
    await page.goto('/explore?' + query.toString());
    await expect(rows).toHaveCount(5);
    expect(await rows.allTextContents()).toEqual(
      batch.records
        .filter(x => x.environment === batch.primary)
        .reverse()
        .map(x => expect.stringContaining(x.body))
    );
    await rows.first().focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await expect(rows.nth(3)).toBeFocused();
    await page.keyboard.press('Enter');
    await checkLog();
    await button(detail, 'Copy log').click();
    expect(JSON.parse(await clipboard(page))).toMatchObject({
      traceId,
      spanId,
      logRecordUid: logId,
      body,
      severityText: 'ERROR'
    });
    await capture(page, tag + '-selected');
  });
  await inspectFallback(page, tag, await clipboard(page));
  const original = page.url();
  const openTrace = async () => {
    await button(detail, 'Open trace').click();
    await expect(exactSpan).toContainText(spanId);
    assertLocation(page.url(), { ...settings, signal: 'traces', traceId, spanId });
  };
  await test.step('Read the linked log in its trace, copy the selected server span, then restore the original row', async () => {
    await openTrace();
    await page.getByRole('tab', { name: 'Attributes', exact: true }).click();
    await button(page, 'Copy span JSON').click();
    const span: unknown = JSON.parse(await clipboard(page));
    expect(span).toMatchObject({
      traceId,
      spanId,
      serviceName: batch.checkout,
      serviceNamespace: batch.namespace,
      deploymentEnvironment: batch.primary,
      spanName: 'POST /checkout',
      spanAttributes: { 'demo.order.id': failure.orderId }
    });
    await page.getByRole('tab', { name: 'Related logs' }).click();
    await expect(page.getByRole('tabpanel').filter({ hasText: body }).last()).toBeVisible();
    await capture(page, tag + '-trace-log');
    await button(page, 'Back to results').click();
    await expect(page).toHaveURL(original);
    await checkLog();
  });
  await test.step('Limit the log list to the selected span and follow its return link', async () => {
    await openTrace();
    await button(page, 'Related logs').click();
    await expect(rows).toHaveCount(1);
    assertLocation(page.url(), { ...settings, signal: 'logs', traceId, spanId });
    await expect(rows.first()).toContainText(body);
    await button(page, 'Back to trace').click();
    await expect(exactSpan).toContainText(spanId);
  });
  await inspectChart(page, batch, original);
  await test.step('Navigate from chart through the selected span to the unchanged five-row result', async () => {
    await button(page, 'Back to trace').click();
    await expect(exactSpan).toContainText(spanId);
    await button(page, 'Back to results').click();
    await expect(page).toHaveURL(original);
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(3)).toContainText(body);
    if (!(await detail.isVisible())) await rows.nth(3).press('Enter');
    await checkLog();
  });
  await checkHttpStatus(page, batch);
});
