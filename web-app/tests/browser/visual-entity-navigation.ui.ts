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

import { expect, test } from '@playwright/test';
import { observeCanvasClock } from './visual-interactions';
import { openVisualPage, prepareVisualPage, readyVisualPage, settleVisualPage } from './visual-page';

for (const width of [1331, 900, 390]) {
  test('keeps entity chapter navigation below the shell header at ' + width + 'px', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width, height: 780 });
    await openVisualPage(page, 'entity-detail', 'en-US');
    const navigation = page.locator('[data-entity-detail-navigation]');
    const actions = navigation.getByRole('button');
    await expect(actions.first()).toBeVisible();
    const initial = await navigation.boundingBox();
    expect(initial?.height).toBeGreaterThan(0);
    // Translated header actions wrap on narrow screens. Scroll past the actual sticky threshold.
    await page.evaluate(y => window.scrollTo(0, y), initial!.y + initial!.height);
    await settleVisualPage(page);
    const headerGap = () =>
      navigation.evaluate(
        node => node.getBoundingClientRect().top - document.querySelector('header')!.getBoundingClientRect().bottom
      );
    await expect.poll(async () => Math.abs(await headerGap())).toBeLessThanOrEqual(1);

    const last = actions.last();
    const id = await last.getAttribute('aria-controls');
    expect(id).toBeTruthy();
    await last.focus();
    await page.keyboard.press('Enter');
    await expect(last).toHaveAttribute('aria-current', 'location');
    await expect(page.locator('#' + String(id))).toBeFocused();
    await settleVisualPage(page);
    expect(Math.abs(await headerGap())).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

    await page.evaluate(() => window.scrollTo(0, 0));
    await settleVisualPage(page);
    await expect.poll(async () => (await navigation.boundingBox())?.y).toBeCloseTo(initial!.y, 0);
    await expect(actions.first()).toHaveAttribute('aria-current', 'location');
    expect(errors).toEqual([]);
  });
}

for (const width of [1331, 390]) {
  test('keeps window values with their resource trends at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await prepareVisualPage(page, 'entity-detail', 'en-US', 'default', { nativeDate: true });
    await observeCanvasClock(page);
    await page.goto('/entities/7?start=1750000020000&end=1750000080000&timeZone=Asia%2FSeoul');
    await readyVisualPage(page, 'entity-detail');
    await expect(page.getByTestId('shell-time-policy')).toContainText('Asia/Seoul');
    const metrics = page.locator('#entity-signals').getByRole('region', { name: 'Metrics', exact: true });
    const figures = metrics.getByRole('figure', { name: /^(Request rate|Error rate|P95 latency)$/ });
    await expect(figures).toHaveCount(3);
    for (const [index, label, value] of [
      [0, 'Request rate', '2/s'],
      [1, 'Error rate', '2.5%'],
      [2, 'P95 latency', '170 ms']
    ] as const) {
      const chart = figures.nth(index);
      await expect(chart.getByText(label, { exact: true })).toBeVisible();
      await expect(chart.getByText(value, { exact: true })).toBeVisible();
      await expect(chart.locator('canvas').first()).toBeVisible();
      await expect(chart.locator('canvas[data-axis-clock]').first()).toHaveAttribute('data-axis-clock', /^00:0[678]:/);
    }
    await settleVisualPage(page);
    const boxes = await figures.evaluateAll(nodes =>
      nodes.map(node => {
        const { top, left, bottom, width } = node.getBoundingClientRect();
        const caption = node.querySelector('figcaption')!.getBoundingClientRect();
        const plot = node.querySelector('canvas')!.getBoundingClientRect();
        return { top, left, bottom, width, gap: plot.top - caption.bottom, over: node.scrollWidth - node.clientWidth };
      })
    );
    for (const box of boxes) {
      expect(box.over).toBeLessThanOrEqual(1);
      expect(box.gap).toBeGreaterThanOrEqual(-1);
      expect(Math.abs(box.width - boxes[0].width)).toBeLessThanOrEqual(1);
    }
    if (width === 1331) expect(Math.abs(boxes[0].top - boxes[2].top)).toBeLessThanOrEqual(1);
    else {
      expect(Math.abs(boxes[0].left - boxes[2].left)).toBeLessThanOrEqual(1);
      expect(boxes[1].top - boxes[0].bottom).toBeGreaterThanOrEqual(8);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}
