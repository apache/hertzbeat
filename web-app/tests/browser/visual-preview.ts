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
import { measureDocument } from './visual-measurements';
import { openVisualPage, settleVisualPage } from './visual-page';

const routes = [
  'monitors',
  'instrumentation-config',
  'explore-metrics',
  'explore-logs',
  'explore-timeseries',
  'explore-patterns',
  'explore-spans',
  'explore-traces'
];
const darkRoutes = ['explore-metrics', 'explore-timeseries', 'explore-spans'];

async function frame(page: Page, name: string) {
  if (process.env.HERTZBEAT_VISUAL_REVIEW !== 'true') {
    await expect(page).toHaveScreenshot(name + '.png');
    return;
  }
  const info = test.info();
  if (!process.env.HERTZBEAT_VISUAL_BASELINES || info.config.updateSnapshots !== 'none')
    throw new Error('Review requires a separate read-only reference build');
  const image = await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css' });
  const start = info.attachments.length;
  try {
    expect(image).toMatchSnapshot(name + '.png');
  } catch (error) {
    // Only a completed pixel comparison can be left for a reviewer. A missing
    // baseline, screenshot failure or other error must still fail the job.
    const files = info.attachments.slice(start).map(a => a.name);
    if (!['expected', 'actual', 'diff'].every(kind => files.includes(name + '-' + kind + '.png'))) throw error;
    info.annotations.push({ type: 'visual change', description: name });
    console.warn('Visual change in ' + name + '. See the expected, actual and diff images.');
  }
}

async function preview(page: Page, id: string, name: string) {
  await frame(page, name);
  if (id === 'explore-timeseries') {
    await page
      .locator('[data-log-representations]')
      .getByRole('button', { name: /^(日志分析|Log analysis)$/u })
      .press('Enter');
    await expect(page.getByRole('dialog').getByRole('combobox').first()).toBeVisible();
    await settleVisualPage(page);
    await frame(page, name + '-settings');
  }
  if (id === 'instrumentation-config') {
    const service = page.getByRole('textbox', { name: /服务名称|Service name/i }).first();
    await service.fill('checkout-demo');
    // Compare the same platform on both builds, including a change in the Ant control.
    const arm = page.getByRole('radio', { name: 'Linux ARM64', exact: true });
    if (await arm.isVisible()) {
      await arm.check();
      await expect(arm).toBeChecked();
    } else {
      const platform = page.getByRole('combobox', { name: /平台|Platform/i });
      await platform.focus();
      await platform.press('ArrowDown');
      await platform.press('ArrowDown');
      await platform.press('Enter');
      await expect(page.locator('.ant-select-selection-item').filter({ hasText: 'Linux ARM64' })).toBeVisible();
    }
    await settleVisualPage(page);
    await frame(page, name + '-edited');
  }
}

test.describe.configure({ mode: 'parallel' });
for (const locale of ['zh-CN', 'en-US']) {
  for (const width of [1331, 390]) {
    const viewport = { width, height: width === 390 ? 844 : 901 };
    test.describe(locale + ' ' + String(width), () => {
      test.use({ locale, viewport });
      for (const theme of ['default', 'dark'] as const) {
        for (const id of theme === 'dark' ? darkRoutes : routes) {
          test(id + ' ' + theme, async ({ page }) => {
            const errors: string[] = [];
            page.on('pageerror', error => errors.push(error.message));
            const missing = await openVisualPage(page, id, locale, theme);
            expect((await measureDocument(page)).state).toBe(id === 'explore-metrics' ? 'empty' : 'rendered');
            await expect(page.getByRole('button', { name: /^(Retry|Try again|重试)$/iu })).toHaveCount(0);
            await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
            await preview(page, id, [id, locale, width, theme].join('-'));
            expect([...missing], 'missing browser fixtures').toEqual([]);
            expect(errors, 'uncaught browser errors').toEqual([]);
          });
        }
      }
    });
  }
}
