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
import { observeMetricStrokes, openMetric } from './production-metric-chart-fixture';
import { expectReachable, resize } from './visual-interactions';
import { settleVisualPage } from './visual-page';

test('saves metric appearance and draws the selected strokes after reload without converting source samples', async ({
  page
}) => {
  await observeMetricStrokes(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1331, height: 901 });
  await openMetric(page, false, 'ms');
  const settings = page.getByRole('button', { name: 'Display settings', exact: true });
  const pick = async (name: string, value: string) => {
    const box = page.getByRole('combobox', { name, exact: true });
    await box.focus();
    await box.press('ArrowDown');
    const option = page.getByRole('option', { name: value, exact: true });
    // WebKit can hit an option while Ant is still preparing its opening transform.
    const dropdown = page.locator('.ant-select-dropdown').filter({ has: option });
    await expect(dropdown).toBeVisible();
    await expect(dropdown).not.toHaveClass(/ant-slide-(up|down)-(appear|enter|leave)/u);
    await expect(dropdown).toHaveCSS('opacity', '1');
    await settleVisualPage(page);
    await expectReachable(option);
    await option.click();
    await expect(box).toHaveAttribute('aria-expanded', 'false');
    await expect(option).toBeHidden();
  };
  await settings.click();
  await settleVisualPage(page);
  await pick('Line style', 'Dashed');
  await pick('Stroke', 'Thick');
  const painted = page.locator('[data-chart-appearance=workbench] canvas[data-dashed-stroke]').first();
  await expect(painted).toBeVisible();
  const color = () => painted.getAttribute('data-dashed-stroke');
  const initial = await color();
  await pick('Color palette', 'Consistent by tag');
  await expect
    .poll(async () => {
      const current = await color();
      return Boolean(current && current !== initial);
    })
    .toBe(true);
  const stroke = await color();
  await pick('Graph unit', 's');
  await expect
    .poll(() => JSON.parse(new URL(page.url()).searchParams.get('metricView') ?? '{}') as unknown)
    .toMatchObject({ chart: { lineStyle: 'dashed', lineWidth: 3, palette: 'consistent', displayUnit: 's' } });
  await expect(painted).toHaveAttribute('data-dashed-stroke', stroke!);
  await page.reload();
  await expect(painted).toBeVisible();
  await expect(painted).toHaveAttribute('data-dashed-stroke', stroke!);
  await resize(page, 390, 760);
  await settings.click();
  await settleVisualPage(page);
  const popover = page.locator('.ant-popover').filter({ has: page.getByRole('combobox', { name: 'Line style' }) });
  await expectReachable(popover);
  await expect(popover.getByText('Dashed', { exact: true })).toBeVisible();
  await expect(popover.getByText('Thick', { exact: true })).toBeVisible();
  const apply = popover.getByRole('button', { name: 'Apply axis range' });
  await expectReachable(apply);
  await resize(page, 320, 640);
  await expectReachable(popover);
  await apply.focus();
  await expect(apply).toBeFocused();
  await expectReachable(apply);
  await settings.click();
  await page.getByRole('tab', { name: 'Data', exact: true }).click();
  const rows = page.getByRole('table', { name: 'Samples' }).locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('3.5 ms');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1);
});
