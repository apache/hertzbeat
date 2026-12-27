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

import type { Locator, Page } from '@playwright/test';
import { api, button, capture, evidence, expect, login, test } from './browser';

import { sourceTitles } from './sources';
import { checkDirectoryGuides } from './directory-guides';
import type { Recipe } from '../../../src/features/instrumentation/model/instrumentation-v2-contract';

type Catalog = {
  sources: {
    id: keyof typeof sourceTitles;
    groupIds: string[];
    recipeIds: string[];
    support: string;
    signals: Recipe['signals'];
  }[];
  groups: { id: string }[];
  recipes: Recipe[];
};

async function checkSearch(page: Page, search: Locator, tiles: Locator, all: Locator, catalog: Catalog) {
  await search.fill('SpringBoot');
  await expect(tiles).toHaveCount(0);
  await all.click();
  await expect(search).toHaveValue('SpringBoot');
  await expect(tiles.first()).toHaveAttribute('aria-label', 'Java');
  for (const [term, title] of Object.entries({
    'demo data': sourceTitles.quick_start,
    OTLP: sourceTitles.other_languages,
    Go: 'Go',
    golang: 'Go',
    'C++': 'C++',
    otelcol: 'OpenTelemetry Collector',
    filelog: 'File logs',
    hostmetrics: 'Host metrics',
    'access.log': 'NGINX access logs',
    '/metrics': 'Prometheus scrape',
    'OTLP relay': 'OTLP relay',
    '15514': 'Syslog',
    'Spring Boot': 'Java',
    Flask: 'Python',
    logger: 'Syslog',
    'Fluent Bit': 'Fluent Bit'
  })) {
    await search.fill(term);
    await expect(tiles).toHaveCount(1);
    await expect(tiles.first()).toHaveAttribute('aria-label', title);
    await expect(all).toHaveAttribute('aria-current', 'true');
  }
  for (const [term, expected] of [
    ['Hybrid', ['OTLP relay', 'File logs', 'Host metrics', 'Prometheus scrape', 'NGINX access logs']],
    ['Contrib', ['OpenTelemetry Collector', 'Fluent Bit', 'Fluentd', 'Logstash', 'Syslog']]
  ] as const) {
    await search.fill(term);
    expect((await tiles.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))).sort()).toEqual(
      [...expected].sort()
    );
  }
  await search.fill('MySQL');
  await expect(tiles).toHaveCount(0);
  await button(page, 'Clear filters').click();
  await expect(search).toHaveValue('');
  await expect(tiles).toHaveCount(catalog.sources.length);
}

async function visibleHint(hint: Locator) {
  await expect(hint).toBeVisible();
  // The tooltip can mount one frame before Ant Design starts its zoom transition.
  await expect
    .poll(() =>
      hint.evaluate(node => {
        const rect = node.getBoundingClientRect();
        const moving = node
          .closest('.ant-tooltip')
          ?.getAnimations({ subtree: true })
          .some(a => a.playState === 'running');
        return (
          !moving &&
          node.checkVisibility({ opacityProperty: true }) &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.width >= node.clientWidth - 0.5 &&
          rect.height >= node.clientHeight - 0.5 &&
          rect.x >= 0 &&
          rect.y >= 0 &&
          rect.right <= window.innerWidth &&
          rect.bottom <= window.innerHeight
        );
      })
    )
    .toBe(true);
  await expect(hint).toBeInViewport({ ratio: 0.99 });
}

async function checkPreviewScope(item: Locator, id: string) {
  const partial = item.locator('[data-preview-scope]');
  if (id === 'python' || id === 'go') {
    await expect(partial).toBeVisible();
    await expect(partial).toHaveText((id === 'python' ? 'Logs' : 'eBPF') + ' · Preview');
  } else await expect(partial).toHaveCount(0);
}

async function checkRouteDetails(page: Page, catalog: Catalog, tag: string, width: number) {
  const checks = [];
  const hint = page.getByRole('tooltip');
  const hybrid = [
    'hertzbeat_hybrid_collector',
    'hertzbeat_host_metrics',
    'hertzbeat_prometheus',
    'hertzbeat_file_logs',
    'nginx'
  ];
  const contrib = ['opentelemetry_collector', 'logstash', 'fluent_bit', 'fluentd', 'syslog'];
  const expectedSignals = { metrics: 'Metrics', logs: 'Logs', traces: 'Traces' };
  await page.mouse.move(0, 0);
  for (const { id, signals } of catalog.sources) {
    const item = page.locator(`button[data-source-id="${id}"]`);
    await item.evaluate(node => node.scrollIntoView({ block: 'center' }));
    const via = hybrid.includes(id)
      ? 'HertzBeat Hybrid Collector'
      : contrib.includes(id)
        ? 'OpenTelemetry Collector Contrib'
        : '';
    const first = id === 'quick_start' ? 'telemetrygen' : id === 'opentelemetry_collector' ? 'OTLP' : sourceTitles[id];
    const path = [first, via, 'OTLP destination (HertzBeat by default)'].filter(Boolean).join(' → ');
    const labels = Object.keys(expectedSignals) as (keyof typeof expectedSignals)[];
    const enabled = labels.filter(signal => signals[signal] !== 'unsupported');
    const summary = await item.innerText();
    for (const signal of enabled) expect(summary, id).toContain(expectedSignals[signal]);
    await checkPreviewScope(item, id);
    if (!hybrid.includes(id)) expect(summary, id).toContain(via ? 'Contrib' : 'Direct');
    if (width === 1440) await item.hover();
    else await item.focus();
    await expect(hint.locator('strong')).toHaveText(path);
    if (id === 'quick_start') await expect(hint).toContainText('telemetrygen generates demo metrics, logs and traces');
    await expect(hint).not.toContainText(/instrumentation\.[a-zA-Z_]|\{\{|\barm64\b/i);
    await visibleHint(hint);
    const bounds = await hint.boundingBox();
    checks.push({ id, path, signals: enabled, bounds });
    if (width === 1440) await page.mouse.move(0, 0);
    else await item.blur();
    await expect(hint).toHaveCount(0);
  }
  evidence(tag + '-routes', { width, checks });
}

async function checkRoutes(page: Page, tag: string, width: number, search: Locator) {
  await test.step('Find Hybrid tasks and identify the separate Syslog relay without relying on hover', async () => {
    const group = page.getByRole('region', { name: 'HertzBeat Hybrid Collector', exact: true });
    await expect(group).toHaveCount(1);
    await expect(group.getByRole('button')).toHaveCount(5);
    for (const task of ['OTLP relay', 'File logs', 'Host metrics', 'NGINX access logs', 'Prometheus scrape']) {
      await expect(group.getByRole('button', { name: task, exact: true })).toBeVisible();
    }
    await expect(page.locator('main')).not.toContainText(/\b(ARM64|AMD64|x86_64|aarch64)\b/i);
    const syslog = page.getByRole('button', { name: 'Syslog', exact: true });
    await expect(syslog).toHaveAccessibleDescription(/127\.0\.0\.1:15514/);
    expect(await syslog.innerText()).toContain('Contrib');
    expect(await syslog.innerText()).toMatch(/Logs/i);
    await expect(group.getByRole('button', { name: 'Syslog' })).toHaveCount(0);
    const hint = page.getByRole('tooltip');
    await syslog.scrollIntoViewIfNeeded();
    if (width === 1440) await syslog.hover();
    else await syslog.focus();
    await expect(hint).toContainText('Syslog → OpenTelemetry Collector Contrib → OTLP destination');
    await expect(hint).toContainText('127.0.0.1:15514');
    await visibleHint(hint);
    await capture(page, tag + '-syslog-route');
    await page.mouse.move(0, 0);
    await search.focus();
    await expect(hint).toHaveCount(0);
  });
}

async function checkCategories(page: Page, catalog: Catalog, list: () => Promise<(string | null)[]>) {
  const categories = {
    quick_start: 'Demo data',
    applications: 'Applications',
    collectors: 'Collectors',
    logs: 'Logs',
    infrastructure: 'Infrastructure'
  };
  for (const [group, name] of Object.entries(categories)) {
    await test.step('Select and verify category ' + name, async () => {
      const expected = catalog.sources
        .filter(s => s.groupIds.includes(group))
        .map(s => sourceTitles[s.id])
        .sort();
      const rail = page
        .locator('nav')
        .getByRole('button', { name: new RegExp('^' + name + '\\s*' + expected.length + '$') });
      await rail.click();
      await expect(rail).toHaveAttribute('aria-current', 'true');
      expect(await list()).toEqual(expected);
      if (group === 'collectors') {
        await expect(
          page.getByRole('region', { name: 'HertzBeat Hybrid Collector', exact: true }).getByRole('button')
        ).toHaveCount(5);
      }
    });
  }
}

for (const width of [1440, 390]) {
  test(
    'directory ' + width + ' • categories, search, keyboard selection and active monitoring',
    { tag: `@directory-${width}` },
    async ({ page, tag }) => {
      if (width === 1440) test.setTimeout(360_000);
      await page.setViewportSize({ width, height: 940 });
      await login(page, '/observability/integration');
      const search = page.getByPlaceholder('Search sources');
      const tiles = page.locator('section[aria-label] button[data-source-id][aria-label]');
      const catalog = await api<Catalog>(page, '/api/instrumentation/catalog');
      const all = button(page, /^Available guides/);
      const list = async () => (await tiles.evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label')))).sort();
      await test.step('Check every visible source against the server catalog and its recipes', async () => {
        await expect(search).toBeVisible();
        expect(catalog.sources.map(s => s.id).sort()).toEqual(Object.keys(sourceTitles).sort());
        expect(
          catalog.sources.every(
            s =>
              s.support !== 'unsupported' &&
              s.recipeIds.length &&
              s.recipeIds.every(id => catalog.recipes.some(r => r.id === id))
          )
        ).toBe(true);
        await expect(tiles).toHaveCount(catalog.sources.length);
        const progress = page.locator('.ant-steps');
        const steps = progress.locator('.ant-steps-item');
        await expect(steps).toHaveCount(4);
        if (width === 390) {
          const proportion = await progress.evaluate(element => {
            const items = element.querySelectorAll('.ant-steps-item');
            return (
              (items.item(3).getBoundingClientRect().right - items.item(0).getBoundingClientRect().left) /
              element.clientWidth
            );
          });
          expect(proportion).toBeGreaterThan(0.9);
        }
        await expect(steps.first().locator('[aria-current="step"]')).toBeVisible();
        expect(await list()).toEqual(Object.values(sourceTitles).sort());
        await expect
          .poll(() =>
            tiles.evaluateAll(
              nodes =>
                nodes.filter(n => {
                  const image = n.querySelector('img');
                  return image ? !image.complete || !image.naturalWidth : !n.querySelector('svg');
                }).length
            )
          )
          .toBe(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await tiles.evaluateAll(nodes => nodes.every(n => !n.matches(':disabled')))).toBe(true);
        await expect(page.locator('details')).toHaveCount(0);
        await capture(page, tag + '-directory');
        evidence(tag + '-sources', {
          width,
          sourceIds: catalog.sources.map(s => s.id),
          recipes: catalog.recipes.map(s => s.id)
        });
      });
      await checkRoutes(page, tag, width, search);
      await test.step('Read the route and advertised signals for every source', () =>
        checkRouteDetails(page, catalog, tag, width));
      await checkCategories(page, catalog, list);
      await test.step('Reset categories, resolve runtime aliases and clear an empty search', async () => {
        await checkSearch(page, search, tiles, all, catalog);
      });
      await test.step('Open the active monitor editor from the directory', async () => {
        const link = page.getByRole('link', { name: 'New monitor', exact: true });
        const href = await link.getAttribute('href');
        expect(href).toMatch(/^\/monitors\//);
        await link.click();
        await expect.poll(() => new URL(page.url()).pathname).toBe('/monitors/new');
        expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/observability/integration');
        await expect(page.getByRole('main')).toBeVisible();
        await page.goBack();
        await expect(search).toBeVisible();
        for (const retired of ['PowerShell', 'pwsh']) {
          await search.fill(retired);
          await expect(tiles).toHaveCount(0);
        }
        await search.fill('demo');
        await expect(tiles).toHaveCount(1);
        await expect(tiles).toHaveAccessibleName(sourceTitles.quick_start);
        await tiles.press('Enter');
        await expect(button(page, 'Continue')).toHaveCount(0);
        await expect(page.getByRole('textbox', { name: 'Service name', exact: true })).toBeEditable();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      });
      if (width === 1440) {
        await button(page, 'Back').click();
        await expect(search).toHaveValue('demo');
        await button(page, 'Start over').click();
        await expect(search).toHaveValue('');
        await checkDirectoryGuides(page, tag, catalog);
      }
    }
  );
}
