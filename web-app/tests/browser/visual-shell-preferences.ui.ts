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
import { expectReachable, resize } from './visual-interactions';
import { openVisualPage, prepareVisualPage, readyVisualPage } from './visual-page';

test('preserves the desktop navigation choice when a narrow layout comes and goes', async ({ page }) => {
  await page.setViewportSize({ width: 1331, height: 901 });
  const missing = await prepareVisualPage(page, 'explore-logs', 'en-US', 'default', { preserveStorage: true });
  await page.goto('/explore?signal=logs&timeRange=last-30m&searchSyntax=structured-v1');
  await readyVisualPage(page, 'explore-logs');
  const sidebar = page.getByTestId('shell-navigation');
  const collapse = page.getByRole('button', { name: 'Collapse navigation' });
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  await expectReachable(collapse);
  await collapse.press('Enter');
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await page.reload();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  const expand = page.getByRole('button', { name: 'Expand navigation' });
  await expand.press('Space');
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  await resize(page, 390, 760);
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await expect(expand).toHaveCount(0);
  await page.reload();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await resize(page, 1331);
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  expect([...missing]).toEqual([]);
});

for (const width of [320, 390, 768]) {
  test('shows the most severe runtime state and opens all diagnostics at ' + String(width), async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await openVisualPage(page, 'explore-logs', 'en-US');
    const trigger = page.getByRole('button', { name: 'Runtime status: Needs attention' });
    await expectReachable(trigger);
    await expect(trigger).toHaveAttribute('data-status', 'degraded');
    await trigger.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Runtime status' });
    await expect(dialog).toBeVisible();
    const groups = dialog.getByRole('group');
    await expect(groups).toHaveCount(3);
    await expect(groups.last()).toContainText('Needs attention');
    await expect(dialog.getByRole('link')).toHaveCount(3);
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await resize(page, 1180);
    await expectReachable(trigger);
    await expect(page.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'false');
    await resize(page, 1181);
    await expect(trigger).toHaveCount(0);
    await expect(page.getByTestId('shell-status-collector')).toHaveAttribute('data-status', 'degraded');
  });
}

for (const width of [320, 390, 768]) {
  test(
    'opens full mobile navigation, keeps the signal scope and restores keyboard focus at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 760 });
      await openVisualPage(page, 'explore-logs', 'en-US');
      const trigger = page.getByRole('button', { name: 'Primary navigation', exact: true });
      const dialog = page.getByRole('dialog', { name: 'Primary navigation', exact: true });
      await expectReachable(trigger);
      const before = new URL(page.url()).searchParams;
      await trigger.press('Enter');
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const current = dialog.getByRole('link', { name: 'Logs', exact: true });
      await expect(current).toHaveAttribute('aria-current', 'page');
      await current.focus();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await trigger.press('Space');
      const metrics = dialog.getByRole('link', { name: 'Metrics', exact: true });
      await expect(metrics).toBeVisible();
      const destination = new URL((await metrics.getAttribute('href'))!, page.url());
      expect(destination.searchParams.get('signal')).toBe('metrics');
      for (const key of ['start', 'end', 'timeRange']) expect(destination.searchParams.get(key)).toBe(before.get(key));
      await metrics.press('Enter');
      await expect(dialog).toBeHidden();
      await expect.poll(() => new URL(page.url()).searchParams.get('signal')).toBe('metrics');
      await trigger.click();
      await expect(dialog.getByRole('link', { name: 'Metrics', exact: true })).toHaveAttribute('aria-current', 'page');
      await resize(page, 1331);
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toHaveCount(0);
      await expect(page.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'false');
    }
  );
}

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test('places the theme switch tooltip inside the viewport with motion ' + reducedMotion, async ({ page }) => {
    await page.setViewportSize({ width: 1331, height: 901 });
    await openVisualPage(page, 'explore-logs', 'en-US');
    await page.emulateMedia({ reducedMotion });
    const toggle = page.getByRole('switch', { name: 'Use dark theme' });
    const detail = page.getByRole('tooltip').filter({ hasText: 'Use dark theme' });
    await toggle.focus();
    await expect(detail).toBeInViewport({ ratio: 1 });
    await toggle.blur();
    await expect(detail).toBeHidden();
    await resize(page, 390);
    await toggle.focus();
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await expect(detail).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

for (const id of ['explore-logs', 'monitors', 'entity-detail', 'entity-window']) {
  test('shows complete header actions before focus or horizontal scrolling on ' + id, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    if (id === 'entity-window') {
      await prepareVisualPage(page, 'entity-detail', 'en-US');
      await page.goto('/entities/7?start=1750000020000&end=1750000080000&timeZone=Asia%2FSeoul');
      await readyVisualPage(page, 'entity-detail');
      await expect(page.getByTestId('shell-time-policy')).toContainText('Asia/Seoul');
    } else await openVisualPage(page, id, 'en-US');
    const header = page.getByRole('banner').first();
    const account = header.locator('button').filter({ has: page.locator('.ant-avatar') });
    for (const width of [320, 390, 440, 520, 700, 701, 768, 900, 961, 1024, 1181, 1331]) {
      await resize(page, width);
      const geometry = await header.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const spine = node.querySelector<HTMLElement>('[class*="headerSpine"]')!;
        const logo = node.querySelector('img')!.getBoundingClientRect();
        const controls = Array.from(node.querySelectorAll('button,[data-testid=shell-time-policy]'));
        const clipped = controls.filter(item => {
          const rect = item.getBoundingClientRect();
          if (!rect.width) return false;
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return (
            rect.left < bounds.left - 1 ||
            rect.right > bounds.right + 1 ||
            rect.top < bounds.top - 1 ||
            rect.bottom > bounds.bottom + 1 ||
            (item.scrollWidth > item.clientWidth + 1 && item.matches('[data-testid=shell-time-policy]')) ||
            !item.contains(hit) ||
            (rect.top < logo.bottom && rect.left < logo.right)
          );
        });
        return {
          overflow: spine.scrollWidth - spine.clientWidth,
          clipped: clipped.map(b => b.getAttribute('aria-label') ?? b.tagName),
          brand: logo.width
        };
      });
      expect(geometry, String(width)).toEqual({ overflow: 0, clipped: [], brand: 144 });
      await expect(account.locator('.ant-avatar-string')).toBeVisible();
      await expect(account.locator('.ant-avatar-string')).toHaveText('O');
    }
  });
}
