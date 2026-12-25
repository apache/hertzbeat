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
import { openVisualPage, settleVisualPage } from './visual-page';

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
    await page.evaluate(() => window.scrollBy(0, 420));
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
