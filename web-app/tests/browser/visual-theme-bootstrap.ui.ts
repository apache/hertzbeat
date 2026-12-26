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
import { installVisualFixtures } from './visual-fixtures';
import { responseGate } from './visual-interactions';
import { openVisualPage } from './visual-page';

for (const saved of [null, 'unsupported', 'blocked', 'default', 'dark', 'compact'] as const) {
  test('pre-paint theme agrees with runtime for ' + String(saved), async ({ page }) => {
    await installVisualFixtures(page, 'monitors');
    await page.addInitScript(value => {
      localStorage.setItem('hertzbeat.locale', 'en-US');
      if (value === 'blocked') {
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw new DOMException('Storage disabled', 'SecurityError');
          }
        });
      } else if (value !== null) localStorage.setItem('hertzbeat.theme', value);
    }, saved);
    const gate = responseGate();
    await page.route('**/*', async route => {
      if (['script', 'stylesheet'].includes(route.request().resourceType())) await gate.pending;
      await route.fallback();
    });
    const theme = saved === 'default' || saved === 'compact' ? saved : 'dark';
    const root = page.locator('html');
    const check = async () => {
      await expect(root).toHaveAttribute('data-theme', theme);
      await expect(root).toHaveCSS('background-color', theme === 'default' ? 'rgb(245, 246, 248)' : 'rgb(13, 15, 20)');
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
        'content',
        theme === 'default' ? '#f5f6f8' : '#0d0f14'
      );
    };
    try {
      await page.goto('/monitors', { waitUntil: 'commit' });
      await page.locator('#root').waitFor({ state: 'attached' });
      await expect(page.locator('#root')).toBeEmpty();
      await check();
    } finally {
      gate.release();
    }
    await expect(page.getByRole('search')).toBeVisible();
    await check();
  });
}

for (const theme of ['default', 'dark', 'compact'] as const) {
  test('native span page size stays legible in the ' + theme + ' theme', async ({ page }) => {
    await openVisualPage(page, 'explore-spans', 'en-US', theme);
    const size = page.getByRole('combobox', { name: 'Rows per page', exact: true });
    await expect(size).toHaveValue('20');
    // WebKit may report the authored dark background while painting a light native
    // widget. Sample the digits and their background, excluding the border and arrow.
    const png = await size.screenshot({ scale: 'css', animations: 'disabled' });
    const contrast = await page.evaluate(
      async src => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const { data } = context.getImageData(4, 4, Math.floor(image.width / 2), image.height - 8);
        function linear(value: number) {
          const x = value / 255;
          return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        }
        const luminance = [];
        for (let i = 0; i < data.length; i += 4) {
          luminance.push(0.2126 * linear(data[i]) + 0.7152 * linear(data[i + 1]) + 0.0722 * linear(data[i + 2]));
        }
        luminance.sort((a, b) => a - b);
        const edge = Math.floor(luminance.length * 0.01);
        return (luminance.at(-edge - 1)! + 0.05) / (luminance[edge] + 0.05);
      },
      'data:image/png;base64,' + png.toString('base64')
    );
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  });
}
