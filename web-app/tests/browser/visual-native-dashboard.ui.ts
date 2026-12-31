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

import { expect, test, type Page } from '@playwright/test';
import dashboard from '../../src/platform/perses/model/fixtures/supported-dashboard.json' with { type: 'json' };
import { prepareVisualPage, settleVisualPage } from './visual-page';
import { resize } from './visual-interactions';

const end = Date.parse('2026-12-07T10:30:00Z');
const start = end - 120000;
const targets = ['First website', 'Second website', 'Pinned website'].map((name, index) => ({
  name,
  id: index + 7,
  app: 'website',
  instance: null
}));

function nativePanel(follow: boolean, grouped = false) {
  const panel = structuredClone(dashboard.spec.panels.jvm);
  panel.spec.display.name = follow ? 'Following response time' : 'Fixed response time';
  const common = { app: 'website', group: 'summary', ...(grouped && { dimension: 'site' }) };
  const monitor = follow ? { mode: 'follow', ...common } : { mode: 'fixed', ids: [9], ...common };
  Object.assign(panel.spec.queries[0].spec.plugin.spec, {
    query: { signal: 'metrics', queryKind: 'time-series', metric: { name: 'responseTime', monitor } }
  });
  return panel;
}

async function nativeBoard(
  page: Page,
  view: 'trend' | 'readings' | 'isolated' = 'trend',
  theme: 'default' | 'dark' = 'default'
) {
  await prepareVisualPage(page, 'dashboards', 'en-US', theme, { nativeDate: true });
  const document = structuredClone(dashboard);
  const items = document.spec.layouts[0].spec.items.slice(0, 2);
  items[1].content.$ref = '#/spec/panels/pinned';
  const spec = {
    ...document.spec,
    variables: [],
    monitorSelector: { app: 'website', defaultId: 7 },
    panels: { jvm: nativePanel(true, view === 'isolated'), pinned: nativePanel(false) },
    layouts: [{ kind: 'Grid', spec: { items } }]
  };
  if (view === 'readings') {
    Object.assign(spec.panels.jvm.spec, { plugin: { kind: 'Table', spec: { density: 'compact' } } });
    Object.assign(spec.panels.pinned.spec, {
      plugin: { kind: 'GaugeChart', spec: { calculation: 'last-number', format: { unit: 'decimal' }, max: 150 } }
    });
  }
  const dashboardKey = document.metadata.name;
  const row = {
    version: 'hertzbeat-perses-v1',
    title: spec.display.name,
    dashboardKey,
    document: { ...document, spec },
    revision: 0
  };
  const calls: number[] = [],
    writes: string[] = [];
  await page.route('**/api/signal/dashboard', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().method());
    return route.fulfill({ json: { code: 0, data: [row] } });
  });
  await page.route('**/api/signal/dashboard-monitors**', route => {
    const { pathname, searchParams } = new URL(route.request().url());
    const id = Number(pathname.split('/')[4]);
    const monitor = targets.find(item => item.id === id);
    if (pathname.endsWith('/samples')) {
      calls.push(id);
      expect(searchParams.get('field')).toBe('responseTime');
      expect(searchParams.get('group')).toBe('summary');
      const isolated = view === 'isolated';
      const points = isolated
        ? Array.from({ length: 32 }, (_, i) => ({
            timestamp: start + i * 3400,
            value: 10 + i,
            dimension: id === 7 ? (i % 2 ? 'site-a' : 'site-b') : null
          }))
        : [0, 30100, 59830, 90200].map(delta => ({
            timestamp: start + delta,
            value: id + delta / 1000,
            dimension: null
          }));
      return route.fulfill({
        json: {
          code: 0,
          data: { monitor, unit: 'ms', intervalSeconds: isolated ? 1 : 30, result: { points, truncated: false } }
        }
      });
    }
    if (pathname.endsWith('/catalog')) {
      const fields = [{ key: 'responseTime', names: { 'en-US': 'Response time' }, unit: 'ms' }];
      return route.fulfill({ json: { code: 0, data: [{ key: 'summary', names: {}, fields, dimensions: [] }] } });
    }
    const data = monitor ?? targets.filter(target => target.name.includes(searchParams.get('search') ?? ''));
    return route.fulfill({ json: { code: 0, data } });
  });
  await page.goto(
    '/observability/dashboards?' +
      new URLSearchParams({
        dashboard: dashboardKey,
        start: String(start),
        end: String(end),
        timeZone: view === 'readings' ? 'Asia/Seoul' : 'UTC'
      }).toString()
  );
  const main = page.getByRole('main');
  if (view !== 'readings') await expect(main.getByRole('img', { name: /response time/u })).toHaveCount(2);
  await settleVisualPage(page);
  return { main, calls, writes };
}

test('dashboard monitor keyboard selection reloads only following panels and leaves the saved default unchanged', async ({
  page
}) => {
  const { main, calls, writes } = await nativeBoard(page);
  expect([...calls].sort()).toEqual([7, 9]);
  const combo = main.getByRole('combobox', { name: 'Dashboard monitor', exact: true });
  await combo.press('Enter');
  await expect(page.getByText('Second website · website (#8)', { exact: true }).last()).toBeVisible();
  await combo.press('ArrowDown');
  await combo.press('Enter');
  await expect.poll(() => calls.at(-1)).toBe(8);
  await settleVisualPage(page);
  expect(calls).toHaveLength(3);
  await expect(main.getByRole('link', { name: 'Open Explore' })).toHaveCount(0);
  calls.length = 0;
  await page.reload();
  await expect(main.getByRole('img', { name: /response time/u })).toHaveCount(2);
  expect([...calls].sort()).toEqual([7, 9]);
  expect(writes).toEqual([]);
});

test('native editor hides telemetry context, restores the local source draft and fits narrow screens', async ({
  page
}) => {
  const { main, writes } = await nativeBoard(page);
  await resize(page, 390);
  await main.getByRole('button', { name: 'Edit dashboard', exact: true }).press('Enter');
  const source = main.getByRole('combobox', { name: 'Metric source' });
  await expect(source).toBeEnabled();
  await expect(main.getByRole('combobox', { name: 'Monitor binding' })).toBeVisible();
  await expect(main.getByText('Operation name', { exact: true })).toHaveCount(0);
  await source.press('Enter');
  await page.getByText('Telemetry (OTLP)', { exact: true }).last().click();
  await expect(main.getByRole('combobox', { name: 'Monitor binding' })).toHaveCount(0);
  await source.press('Enter');
  await page.getByText('Monitor field', { exact: true }).last().click();
  await expect(main.getByText('Response time (ms)', { exact: true }).first()).toBeVisible();
  await expect(main.getByRole('combobox', { name: 'Monitor binding' })).toBeEnabled();
  await settleVisualPage(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  expect(writes).toEqual([]);
});

for (const theme of ['default', 'dark'] as const) {
  test(
    'monitor table uses the dashboard zone and an unconfigured gauge uses the ' + theme + ' accent',
    async ({ page }) => {
      await page.addInitScript(() => {
        const draw = Reflect.get(CanvasRenderingContext2D.prototype, 'fillText');
        CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
          if (text.includes('ms') && this.canvas instanceof HTMLCanvasElement) {
            this.canvas.dataset.readingFont = this.font;
            this.canvas.dataset.readingWidth = String(this.measureText(text).width);
          }
          draw.call(this, text, ...args);
        };
      });
      const { main, calls, writes } = await nativeBoard(page, 'readings', theme);
      const table = main.locator('[data-dashboard-plugin="Table"]');
      await expect(table).toContainText('Asia/Seoul');
      await expect(table).toContainText('Monitor ID');
      await expect(table).not.toContainText('hertzbeat_monitor_id');
      await expect(table).toContainText('19:29:30');
      await expect(table).toContainText(/97\.2(?:0)?\s*ms/u);
      await expect(table).not.toContainText(String(start + 90200));
      const gauge = main.locator('[data-dashboard-plugin="GaugeChart"] canvas').first();
      await expect(gauge).toBeVisible();
      const accent = await gauge.evaluate(element =>
        getComputedStyle(element).getPropertyValue('--hb-brand-accent').trim()
      );
      await expect
        .poll(() =>
          gauge.evaluate((element: HTMLCanvasElement, hex: string) => {
            const pixels = element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data;
            const rgb = Number.parseInt(hex.slice(1), 16);
            let colored = 0;
            for (let i = 0; i < pixels.length; i += 4) {
              if (pixels[i + 3] > 200 && ((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]) === rgb) colored++;
            }
            return (colored * 4) / pixels.length;
          }, accent)
        )
        .toBeGreaterThan(0.01);
      await expect(gauge).toHaveAttribute('data-reading-font', /Geist/u);
      await expect
        .poll(async () =>
          Number.parseFloat((await gauge.getAttribute('data-reading-font'))?.match(/([\d.]+)px/u)?.[1] ?? '0')
        )
        .toBeGreaterThan(16);
      for (const width of [1331, 390]) {
        if (width === 390) await resize(page, width);
        await gauge.scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            gauge.evaluate(c => {
              const pixels = Number(c.dataset.readingWidth);
              return pixels > 0 && pixels <= c.getBoundingClientRect().width;
            })
          )
          .toBe(true);
      }
      expect([...calls].sort()).toEqual([7, 9]);
      expect(writes).toEqual([]);
    }
  );
}

test('isolated native collections remain visible and only grouped trends need a legend', async ({ page }) => {
  const { main, calls, writes } = await nativeBoard(page, 'isolated');
  const grouped = main.getByRole('img', { name: 'Following response time' });
  const single = main.getByRole('img', { name: 'Fixed response time' });
  const plot = single.locator('canvas').first();
  await expect(plot).toBeVisible();
  // Count painted samples, excluding the neutral axes and their labels.
  await expect
    .poll(() =>
      plot.evaluate((canvas: HTMLCanvasElement) => {
        const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let colored = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] < 95) continue;
          const r = pixels[i],
            g = pixels[i + 1],
            b = pixels[i + 2];
          if (Math.max(r, g, b) - Math.min(r, g, b) > 40) colored++;
        }
        return colored;
      })
    )
    .toBeGreaterThan(32);
  await expect(single).not.toContainText('Pinned website');
  await expect(grouped).toContainText('site-a');
  await expect(grouped).toContainText('site-b');
  expect([...calls].sort()).toEqual([7, 9]);
  expect(writes).toEqual([]);
});
