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

import { expect, test, type Locator } from '@playwright/test';
import { prepareVisualPage } from './visual-page';

const minute = 60_000;
const base = Date.UTC(2026, 3, 15, 7, 21);
const start = base + 45_000;
const end = base + 5 * minute + 30_000;
const params = {
  signal: 'logs',
  timeRange: 'last-30m',
  searchSyntax: 'structured-v1',
  timeZone: 'Asia/Seoul',
  start: String(start),
  end: String(end)
};

// Measure the filled spans as fractions of this canvas, independent of device scale and tick fonts.
async function bars(canvas: Locator) {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const width = node.width;
    const line = node.getContext('2d')!.getImageData(0, Math.floor(node.height * 0.4), width, 1).data;
    const spans: Array<{ width: number; center: number }> = [];
    let length = 0;
    for (let x = 0; x <= width; x++) {
      if (x < width && line[4 * x + 3] > 180) {
        length++;
      } else {
        if (length > width * 0.02) spans.push({ width: length / width, center: (x - length / 2) / width });
        length = 0;
      }
    }
    return spans;
  });
}

test('log volume clips real buckets, keeps the empty interval and zooms within the query', async ({ page }) => {
  const missing = await prepareVisualPage(page, 'explore-logs', 'en-US');
  const calls: Array<{ start: number; end: number }> = [];
  await page.route('**/api/logs/stats/trend?*', route => {
    const query = new URL(route.request().url()).searchParams;
    const window = { start: Number(query.get('start')), end: Number(query.get('end')) };
    calls.push(window);
    const buckets = [0, 1, 2, 4, 5]
      .map(index => ({ start: base + index * minute, count: index === 2 ? 0 : 1 }))
      .filter(bucket => bucket.start <= window.end && bucket.start + minute > window.start);
    return route.fulfill({ json: { code: 0, data: { ...window, intervalMs: minute, buckets } } });
  });
  await page.goto('/explore?' + new URLSearchParams(params).toString());
  const trend = page.getByRole('region', { name: 'Log trend', exact: true });
  const canvas = trend.locator('canvas').first();
  await expect(canvas).toBeVisible();
  await expect.poll(() => bars(canvas)).toHaveLength(4);
  const [first, full, other, last] = (await bars(canvas)).map(part => part.width);
  expect(first / full).toBeCloseTo(0.25, 1);
  expect(last / full).toBeCloseTo(0.5, 1);
  expect(other / full).toBeCloseTo(1, 1);
  expect(calls).toEqual([{ start, end }]);
  const bounds = await canvas.boundingBox();
  const y = bounds!.y + bounds!.height * 0.4;
  await page.mouse.move(bounds!.x + bounds!.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + bounds!.width * 0.8, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => calls.length).toBe(2);
  const selected = calls[1];
  expect(selected.start).toBeGreaterThan(start);
  expect(selected.end).toBeLessThan(end);
  expect(selected.end).toBeGreaterThan(selected.start);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    start: String(selected.start),
    end: String(selected.end),
    timeZone: params.timeZone
  });
  expect([...missing]).toEqual([]);
});

test('grouped bars identify the actual log bucket in the selected time zone', async ({ page }) => {
  const missing = await prepareVisualPage(page, 'explore-logs', 'en-US');
  const spec = { limit: 20, order: 'count-desc', minCount: 1, intervalMs: minute };
  const field = { id: 'builtin:serviceName', source: 'builtin', key: 'serviceName' };
  const group = (value: string, slots: number[]) => ({
    kind: 'value',
    value,
    count: slots.length * 120,
    buckets: slots.map(i => ({ start: base + minute * i, count: 120 }))
  });
  const data = {
    ...spec,
    window: { start, end },
    view: 'timeseries',
    field,
    matchingTotal: 360,
    truncated: false,
    groups: [group('gateway', [0, 5]), group('catalog', [2])]
  };
  await page.route('**/api/logs/analysis?*', route => route.fulfill({ json: { code: 0, data } }));
  const analysis = { ...spec, version: 1, representation: 'timeseries', field: field.id };
  await page.goto('/explore?' + new URLSearchParams({ ...params, logAnalysis: JSON.stringify(analysis) }).toString());
  const chart = page.getByRole('img', { name: 'Timeseries', exact: true });
  const canvas = chart.locator('canvas').first();
  await expect(canvas).toBeVisible();
  await expect.poll(() => bars(canvas)).toHaveLength(3);
  const bounds = await canvas.boundingBox();
  const spans = await bars(canvas);
  for (const [i, time] of ['16:21', '16:23', '16:26'].entries()) {
    await page.mouse.move(bounds!.x + bounds!.width * spans[i].center, bounds!.y + bounds!.height * 0.4);
    await expect(page.getByText('2026-04-15 ' + time + ':00.000 +09:00', { exact: true })).toBeVisible();
  }
  expect([...missing]).toEqual([]);
});
