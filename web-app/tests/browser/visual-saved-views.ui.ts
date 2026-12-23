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
import { expectReachable, rect, resize } from './visual-interactions';
import { openVisualPage, settleVisualPage } from './visual-page';

const pages = { metrics: 'explore-metrics', logs: 'explore-logs', traces: 'explore-spans' };

for (const [signal, id] of Object.entries(pages)) {
  for (const width of [1331, 390]) {
    test('opens and applies a ' + signal + ' view with the keyboard at ' + String(width), async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 760 : 901 });
      const requests: string[] = [];
      const label = signal + ' example';
      await openVisualPage(page, id, 'en-US', 'default', () =>
        page.route('**/api/signal/saved-view/*', async route => {
          const kind = new URL(route.request().url()).pathname.split('/').at(-1);
          if (!kind) throw new Error('No signal');
          requests.push(kind);
          const data = [' example', ' second'].map((suffix, index) => ({
            signal: kind,
            viewKey: kind + '-' + String(index),
            label: kind + suffix,
            description: '测试一条很长的中文描述，确保最窄屏幕上的当前视图与常用操作仍然可见。',
            route: '/explore?signal=' + kind,
            payload: JSON.stringify({ version: 1, query: { signal: kind, timeRange: 'last-1h' } })
          }));
          await route.fulfill({ json: { code: 0, data, msg: null } });
        })
      );
      expect(requests).toHaveLength(0);
      const trigger = page.locator('[data-signal-view-trigger]:visible');
      await trigger.focus();
      await trigger.press('Enter');
      const views = page.getByRole('complementary', { name: 'Views' });
      const row = views.getByRole('button', { name: label, exact: true });
      await expect(row).toBeVisible();
      expect(requests).toContain(signal);
      await expect(views.getByRole('button', { name: / example$/ })).toHaveCount(1);
      const sort = views.getByRole('combobox', { name: 'Sort saved views' });
      await sort.press('ArrowDown');
      await expect(sort).toHaveAttribute('aria-expanded', 'true');
      await sort.press('Escape');
      await expect(sort).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      const favorite = views.getByRole('checkbox', { name: 'Add ' + label + ' to favorites' });
      await favorite.press('Space');
      await expect(views.getByRole('checkbox', { name: 'Remove ' + label + ' from favorites' })).toBeChecked();
      const search = views.getByRole('textbox', { name: 'Filter views' });
      await search.fill('example');
      await expect(views.getByRole('button', { name: signal + ' second' })).toHaveCount(0);
      await settleVisualPage(page);
      const bounds = await rect(views);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(width + 1);
      if (signal !== 'logs') {
        const actions = page.getByRole('dialog', { name: 'Query actions' });
        const menu = await rect(actions);
        expect(menu.x).toBeGreaterThanOrEqual(0);
        expect(menu.right).toBeLessThanOrEqual(width + 1);
        expect(await actions.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
      await expectReachable(row);
      await row.focus();
      await row.press('Enter');
      await expect.poll(() => new URL(page.url()).searchParams.get('savedView')).toBe(signal + '-0');
      await expect.poll(() => new URL(page.url()).searchParams.get('timeRange')).toBe('last-1h');
      await expect(row).toHaveAttribute('aria-current', 'true');
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(trigger).toContainText(label);
      await row.press('Escape');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toBeFocused();
      await page.reload();
      await expect(trigger).toContainText(label);
      await resize(page, width);
      await expectReachable(trigger);
    });
  }
}

for (const [signal, id] of Object.entries(pages)) {
  test('retries just the failed ' + signal + ' view list with its filter intact', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 760 });
    const requests: string[] = [];
    await openVisualPage(page, id, 'en-US', 'default', () =>
      page.route('**/api/signal/saved-view/*', async route => {
        const kind = new URL(route.request().url()).pathname.split('/').at(-1);
        if (!kind) throw new Error('No signal');
        requests.push(kind);
        if (kind === signal && requests.filter(key => key === signal).length === 1) {
          await route.fulfill({ status: 503, json: { code: 503, data: null } });
          return;
        }
        const record = {
          signal: kind,
          viewKey: kind + '-retry',
          label: kind + ' recovered',
          route: '/explore?signal=' + kind,
          payload: JSON.stringify({ version: 1, query: { signal: kind, timeRange: 'last-1h' } })
        };
        await route.fulfill({ json: { code: 0, data: [record], msg: null } });
      })
    );
    const trigger = page.locator('[data-signal-view-trigger]:visible');
    await trigger.press('Enter');
    const rail = page.getByRole('complementary', { name: 'Views' });
    const filter = rail.getByRole('textbox', { name: 'Filter views' });
    await filter.fill('recover');
    const retry = rail.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible();
    const previous = requests.slice();
    await retry.press('Enter');
    await expect(rail.getByRole('button', { name: signal + ' recovered', exact: true })).toBeVisible();
    await expect(filter).toBeFocused();
    await expect(filter).toHaveValue('recover');
    await expect(retry).toHaveCount(0);
    expect(requests.slice(previous.length)).toEqual([signal]);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  });
}
