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
import { expectReachable, rect } from './visual-interactions';
import { openVisualPage, settleVisualPage } from './visual-page';

for (const width of [1331, 390, 320]) {
  test('keeps long monitor application options legible and selectable at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const labels = ['普通网站', '跨区域订单网关应用监控'.repeat(4), 'checkout_gateway_'.repeat(6)] as const;
    await openVisualPage(page, 'monitors', 'en-US', 'default', () =>
      page.route('**/api/apps/hierarchy?*', route =>
        route.fulfill({
          json: {
            code: 0,
            data: labels.map((label, i) => ({ value: 'example' + String(i), category: 'http', hide: false, label }))
          }
        })
      )
    );
    const combo = page.getByRole('search').getByRole('combobox', { name: 'Application' });
    await combo.press('ArrowDown');
    const popup = page.locator('.ant-select-dropdown:visible');
    const target = popup.locator('.ant-select-item-option-content');
    await expect(target.filter({ hasText: labels[2] })).toBeVisible();
    await settleVisualPage(page);
    const bounds = await rect(popup);
    expect(bounds.x).toBeGreaterThanOrEqual(-1);
    expect(bounds.right).toBeLessThanOrEqual(width + 1);
    for (const label of labels) {
      const item = target.filter({ hasText: label });
      await item.scrollIntoViewIfNeeded();
      const excess = await item.evaluate(el =>
        Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight)
      );
      expect(excess, 'option should display the full label').toBeLessThanOrEqual(1);
    }
    const last = target.filter({ hasText: labels[2] });
    await last.scrollIntoViewIfNeeded();
    await expectReachable(last);
    await last.click();
    await expect(popup).toHaveCount(0);
    const selected = page.getByRole('search').locator('.ant-select-selection-item').filter({ hasText: labels[2] });
    await expect(selected).toBeVisible();
    await expect(selected).toHaveAttribute('title', labels[2]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await expect(combo).toHaveAttribute('aria-expanded', 'false');
  });
}
