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
import { installBackendContract } from './production-browser-support';

// Engineering fixture only; every API response is synthetic in a fresh context.
test.skip(({ baseURL }) => baseURL !== 'http://127.0.0.1:4289', 'Requires isolated synthetic preview');

test('Explore keeps its keyboard-opened time editor inside the viewport', async ({ page }) => {
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  await page.goto('/explore?signal=logs&start=1000&end=2000');
  const trigger = page.getByRole('button', { name: 'Time range', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Time range' });
  const panel = page.locator('.ant-popover').filter({ has: dialog });

  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeFocused();
    await expect
      .poll(async () => {
        const box = await panel.boundingBox();
        return box !== null && box.width > 0 && box.x >= 0 && box.x + box.width <= width;
      })
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
});

for (const { width, route } of [
  { width: 320, route: '/explore?signal=logs&start=1000&end=2000' },
  { width: 390, route: '/explore?signal=logs&start=1000&end=2000' },
  { width: 700, route: '/explore?signal=logs&start=1000&end=2000' },
  { width: 390, route: '/observability/services?start=1000&end=61000' },
  { width: 390, route: '/observability/dashboards?dashboard=audit&start=1000&end=61000' },
  { width: 320, route: '/monitors' }
]) {
  test(`narrow ${route} header actions remain reachable by Tab and Shift+Tab at ${width}px`, async ({
    page
  }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    await installBackendContract(page, { setupComplete: true, authenticated: true });
    await page.goto(route);
    const status = page.getByRole('button', { name: 'Runtime status: Needs attention', exact: true });
    await expect(status).toBeVisible();
    if (route.startsWith('/observability/') || route.startsWith('/explore')) {
      await expect(page.getByTestId('shell-time-policy')).toHaveCount(0);
      await expect.poll(() => new URL(page.url()).searchParams.get('start')).toBe('1000');
    }
    await status.press('Enter');
    const summary = page.getByRole('dialog', { name: 'Runtime status' });
    await expect.poll(() => summary.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await expect(summary.getByRole('group', { name: 'Server status details' })).toContainText('Available');
    await expect(summary.getByRole('group', { name: 'GreptimeDB status details' })).toContainText('Available');
    await expect(summary.getByRole('group', { name: 'Collector status details' })).toContainText('Needs attention');
    await page.keyboard.press('Escape');
    await expect(summary).toBeHidden();
    await expect(status).toBeFocused();
    const statusWidth = (await status.boundingBox())!.width;
    const clip = (await page.locator('[class*="headerSpine"]').boundingBox())!;
    const actions = page.locator('[class*="headerActions"]');
    const controls = actions.locator('button:not([disabled]), a[href], [tabindex="0"]');
    const count = await controls.count();
    expect(count).toBeGreaterThanOrEqual(4);
    await controls.first().focus();
    const visited = [];
    for (let index = 0; index < count; index++) {
      const control = controls.nth(index);
      await expect(control).toBeFocused();
      await testInfo.attach(`focus-${index}`, {
        body: await page.evaluate<string>(
          `JSON.stringify({ label: document.activeElement?.getAttribute('aria-label'), rect: document.activeElement?.getBoundingClientRect().toJSON(), spine: [...document.querySelectorAll('[class*=headerSpine]')].map(e=>({ rect:e.getBoundingClientRect().toJSON(), width:e.clientWidth, full:e.scrollWidth, left:e.scrollLeft })), pageWidth:document.documentElement.scrollWidth })`
        ),
        contentType: 'application/json'
      });
      await expect
        .poll(async () => {
          const box = await control.boundingBox();
          return box != null && box.x >= clip.x - 1 && box.x + box.width <= clip.x + clip.width + 1;
        })
        .toBe(true);
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(clip.x - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(clip.x + clip.width + 1);
      expect(box.y).toBeGreaterThanOrEqual(0);
      visited.push({ label: await control.getAttribute('aria-label'), box });
      if (index + 1 < count) await page.keyboard.press('Tab');
    }
    // Real keyboard activation also works once the last off-screen action is reached.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(controls.last()).toBeFocused();
    for (let index = count - 2; index >= 0; index--) {
      await page.keyboard.press('Shift+Tab');
      await expect(controls.nth(index)).toBeFocused();
      const box = (await controls.nth(index).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(clip.x - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(clip.x + clip.width + 1);
    }
    expect((await status.boundingBox())!.width).toBeCloseTo(statusWidth, 1);
    await testInfo.attach('keyboard-reachability', {
      body: JSON.stringify({ width, statusWidth, visited }, null, 2),
      contentType: 'application/json'
    });
  });
}
