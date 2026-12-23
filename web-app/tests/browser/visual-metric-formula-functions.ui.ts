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

import { expect, test } from '@playwright/test';
import { routeMetricFrames, routeMetricLabels } from './production-metric-chart-fixture';
import { prepareVisualPage } from './visual-page';

for (const [locale, width] of [
  ['en-US', 1331],
  ['zh-CN', 390]
] as const) {
  test('chooses a metric function by keyboard and keeps its legend alias at ' + width + 'px', async ({ page }) => {
    const zh = locale === 'zh-CN';
    const missing = await prepareVisualPage(page, 'explore-metrics', locale);
    const { start, end } = await routeMetricFrames(page, false, 'm', undefined, 'harbor');
    await routeMetricLabels(page);
    let release: () => void = () => {};
    const response = new Promise<void>(resolve => {
      release = resolve;
    });
    if (zh)
      await page.route(
        '**/api/ingestion/otlp/metrics/console?*',
        async route => {
          await response;
          await route.fallback();
        },
        { times: 1 }
      );
    await page.setViewportSize({ width, height: 901 });
    const metricPlan = JSON.stringify({
      version: 1,
      queries: [{ refId: 'a', metric: 'test_water_level' }],
      formulas: [{ id: 'f1', expression: 'a', alias: 'Level' }]
    });
    const params = new URLSearchParams({ signal: 'metrics', metricPlan, start: String(start), end: String(end) });
    await page.goto('/explore?' + params.toString());
    const label = zh ? 'f1 的图例别名' : 'Legend alias for f1';
    const alias = page.getByRole('textbox', { name: label, exact: true });
    const formula = page.getByRole('textbox', { name: zh ? '公式 f1' : 'Formula f1', exact: true });
    const add = page.getByRole('button', {
      name: zh ? '为公式 f1 添加函数' : 'Add function to formula f1',
      exact: true
    });
    await expect(alias).toHaveValue('Level');
    if (!zh) await expect(page.locator('canvas').first()).toBeVisible();
    const title = zh ? '上游服务最近二十九个有效观测点的移动平均水位' : 'Mean water level';
    await formula.fill('a + 3');
    await alias.fill(title);
    await page.keyboard.press('Shift+Tab');
    await expect(add).toBeFocused();
    await expect(add).toBeInViewport();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: /^abs/ }) });
    await expect(menu.getByRole('menuitem')).toHaveCount(63);
    for (const name of ['fill', 'default_zero']) {
      await expect(menu.getByRole('menuitem', { name: new RegExp('^' + name) })).toBeDisabled();
    }
    const first = menu.getByRole('menuitem', { name: /^abs/ });
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport();
    release();
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport();
    await page.keyboard.press('End');
    const last = menu.getByRole('menuitem', { name: /^calendar_shift/ });
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport();
    await expect
      .poll(() =>
        menu.evaluate(node => {
          const box = node.getBoundingClientRect();
          return (
            box.top >= -1 &&
            box.left >= -1 &&
            box.right <= innerWidth + 1 &&
            node.scrollWidth <= node.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth + 1 &&
            box.bottom <= innerHeight + 1
          );
        })
      )
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(add).toBeFocused();
    await add.press('Enter');
    await menu.getByRole('menuitem', { name: /rollingavg_29/ }).press('Enter');
    await expect(formula).toHaveValue('rollingavg_29(a + 3)');
    await expect(formula).toBeFocused();
    await expect(alias).toHaveValue(title);
    await page.getByRole('button', { name: zh ? '查询' : 'Query', exact: true }).press('Enter');
    await expect
      .poll(() => JSON.parse(new URL(page.url()).searchParams.get('metricPlan') ?? '{}') as unknown)
      .toMatchObject({ formulas: [{ id: 'f1', expression: 'rollingavg_29(a + 3)', alias: title }] });
    await page.reload();
    await expect(alias).toHaveValue(title);
    await expect(formula).toHaveValue('rollingavg_29(a + 3)');
    const source = page.getByRole('checkbox', { name: /^a · / });
    await expect(source.locator('xpath=ancestor::label')).toHaveText('A');
    await expect(page.getByRole('checkbox', { name: new RegExp('^f1 · ' + title + ' · ') })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect([...missing]).toEqual([]);
  });
}
