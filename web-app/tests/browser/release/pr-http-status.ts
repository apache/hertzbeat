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
import { scope, type Purchase } from './pr-orders';

const predicate = 'hertzbeat.http.status_code=503';

type Trace = {
  traceId: string;
  representativeSpan: { spanId: string; serviceName: string; serviceNamespace: string };
};

async function resultsFor(page: Page, batch: Purchase, filtered: boolean, submit: () => Promise<unknown>) {
  const response = await exchange(page, 'GET', '/api/traces/list', submit);
  const params = new URL(response.url()).searchParams;
  const query = { serviceName: batch.checkout, serviceNamespace: batch.namespace, environment: batch.primary };
  const window = { start: batch.start, end: batch.end };
  for (const [key, value] of Object.entries({ ...query, ...window }))
    expect(params.getAll(key), key).toEqual([String(value)]);
  expect(params.getAll('attributeFilter')).toEqual(filtered ? [predicate] : []);
  const selected = batch.records.filter(x => x.environment === batch.primary && (!filtered || x.httpStatus === 503));
  const { content: actual, totalElements } = await responseData<{ content: Trace[]; totalElements: number }>(response);
  expect(totalElements).toBe(selected.length);
  expect(actual).toHaveLength(selected.length);
  const links = page.getByRole('link', { name: /^Investigate / });
  await expect(links).toHaveCount(selected.length);
  const rows = [];
  for (const order of selected) {
    const { traceId } = order;
    const spanId = filtered ? order.spanId : order.rootSpanId;
    const span = {
      spanId,
      serviceName: filtered ? batch.checkout : batch.storefront,
      serviceNamespace: batch.namespace
    };
    expect(actual.find(x => x.traceId === traceId)?.representativeSpan).toMatchObject(span);
    const href = await page.getByRole('link', { name: new RegExp('trace ' + traceId) }).getAttribute('href');
    const target = new URL(href!, page.url()).searchParams;
    expect(target.getAll('traceId')).toEqual([traceId]);
    expect(target.getAll('spanId')).toEqual([spanId]);
    rows.push({ traceId, spanId });
  }
  const location = new URL(page.url()).searchParams;
  for (const [key, value] of Object.entries(scope(batch))) expect(location.getAll(key)).toEqual([value]);
  expect(location.getAll('attributeFilter')).toEqual(filtered ? [predicate] : []);
  return {
    query: Object.fromEntries(params),
    window: { start: Number(params.get('start')), end: Number(params.get('end')) },
    rows
  };
}

export async function checkHttpStatus(page: Page, batch: Purchase) {
  const tag = batch.checkout;
  const query = async () => button(page, 'Query').click();
  const field = page.getByRole('combobox', { name: 'HTTP status', exact: true });
  const status = page.locator('.ant-select').filter({ has: field });
  await test.step('Filter the seven real requests by HTTP 503, then reload the same trace and server span', async () => {
    const params = new URLSearchParams({ signal: 'traces', ...scope(batch) });
    await page.goto('/explore?' + params.toString());
    await expect(page.getByRole('link', { name: /^Investigate / })).toHaveCount(5);
    await field.click();
    await field.fill('503');
    await field.press('Enter');
    await expect(status).toContainText('503');
    const initial = await resultsFor(page, batch, true, query);
    const reload = await resultsFor(page, batch, true, () => page.reload());
    expect(reload).toEqual(initial);
    evidence(tag + '-http-applied', { initial, reload });
    await capture(page, tag + '-http-503');
  });
  await test.step('Remove the draft status filter, keep the applied result, then restore all five matching trace IDs', async () => {
    await status.hover();
    await status.locator('.ant-select-clear').click();
    await expect(
      page.getByText('Query draft changed. Results still show the last executed query.', { exact: true })
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /^Investigate / })).toHaveCount(1);
    expect(new URL(page.url()).searchParams.get('attributeFilter')).toBe(predicate);
    const clear = await resultsFor(page, batch, false, query);
    await expect(status).not.toContainText('503');
    evidence(tag + '-http-restored', clear);
    await capture(page, tag + '-http-restored');
  });
}
