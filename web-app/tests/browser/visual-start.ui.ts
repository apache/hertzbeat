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
import { openVisualPage } from './visual-page';
import { resize } from './visual-interactions';

for (const locale of ['en-US', 'zh-CN']) {
  test('start page has keyboard-accessible recent queries and monitor links in ' + locale, async ({ page }) => {
    const allPages: string[] = [];
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname === '/api/monitors' && !url.searchParams.has('status')) allPages.push(url.search);
    });
    await openVisualPage(page, 'dashboard', locale);
    const main = page.getByRole('main');
    const monitor = main.getByRole('link', { name: 'checkout-api', exact: true });
    const recent = main.getByRole('tab', { name: locale === 'en-US' ? 'Recent' : '最近访问' });
    const overview = main.getByRole('tab', { name: locale === 'en-US' ? 'Overview' : '概览' });
    await expect(monitor).toHaveAttribute('href', '/monitors/7');
    for (const width of [1331, 390]) {
      await resize(page, width);
      await expect(monitor).toBeVisible();
      await overview.focus();
      await overview.press('ArrowRight');
      await expect(recent).toBeFocused();
      await recent.press('Enter');
      await expect(recent).toHaveAttribute('aria-selected', 'true');
      await expect(monitor).toBeHidden();
      await recent.press('ArrowLeft');
      await overview.press('Enter');
      await expect(monitor).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
    expect(allPages).toHaveLength(1);
    const query = new URLSearchParams(allPages[0]);
    expect(query.get('sort')).toBe('gmtUpdate');
    expect(query.get('order')).toBe('desc');
    await monitor.press('Enter');
    await expect(page).toHaveURL(/\/monitors\/7(?:\?|$)/u);
  });
}
