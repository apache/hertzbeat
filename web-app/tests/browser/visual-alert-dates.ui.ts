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

import { expect, test, type Page } from '@playwright/test';
import { prepareVisualPage } from './visual-page';

async function openPicker(page: Page) {
  const dialog = page.getByRole('dialog').last();
  await dialog.locator('.ant-picker input').first().click();
  const popup = page.locator('.ant-picker-dropdown:visible').first();
  await expect(popup).toBeInViewport({ ratio: 0.95 });
  const accept = popup.locator('.ant-picker-ok button');
  await expect(accept).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      accept.evaluate(node => {
        const box = node.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return hit === node || node.contains(hit);
      })
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  await expect(dialog).toBeVisible();
}

for (const width of [1331, 390]) {
  test('opens the time export calendar with reduced motion at ' + width, async ({ page }) => {
    const missing = await prepareVisualPage(page, 'alerts', 'en-US');
    await page.setViewportSize({ width, height: 901 });
    await page.goto('/alerts');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Export by time range' }).click();
    await openPicker(page);
    expect([...missing]).toEqual([]);
  });
  test('opens the silence calendar and clock with reduced motion at ' + width, async ({ page }) => {
    const missing = await prepareVisualPage(page, 'alert-silences', 'en-US');
    await page.setViewportSize({ width, height: 901 });
    await page.goto('/alerts/silences');
    await page.getByRole('button', { name: 'New silence', exact: true }).click();
    const name = page.getByRole('textbox', { name: 'Silence Strategy Name' });
    await name.fill('Local schedule');
    await openPicker(page);
    await expect(name).toHaveValue('Local schedule');
    await page.getByText('Periodic Silence', { exact: true }).click();
    await openPicker(page);
    await expect(name).toHaveValue('Local schedule');
    await page.keyboard.press('Escape');
    await expect(name).toBeHidden();
    expect([...missing]).toEqual([]);
  });
}
