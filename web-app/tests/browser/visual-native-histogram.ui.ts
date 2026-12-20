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

import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { openMetric } from './production-metric-chart-fixture';
import { rect } from './visual-interactions';
import tokens from '../../src/shared/theme/visual-tokens.json' with { type: 'json' };

for (const width of [1331, 390]) {
  test(
    'native histograms keep their bucket values, keyboard navigation and selected view at ' + String(width),
    async ({ page }) => {
      await page.setViewportSize({ width, height: 901 });
      const chart = await openMetric(page, false, 'ms', [
        { count: '0', sum: '0', buckets: [] },
        {
          count: '13',
          sum: '21',
          buckets: [
            [3, '-0', '0', '2'],
            [0, '0.5', '1', '3'],
            [0, '1', '2', '6'],
            [0, '2', '4', '2']
          ]
        }
      ]);
      const box = (name: string) => rect(page.getByRole('button', { name, exact: true }));
      const [settings, actions, download] = await Promise.all([
        box('Display settings'),
        box('Chart actions'),
        box('Download CSV')
      ]);
      expect(actions.height).toBeGreaterThanOrEqual(tokens.length['control-height-regular']);
      expect(Math.abs(download.height - settings.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(download.height - actions.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(download.center - actions.center)).toBeLessThanOrEqual(1);
      expect(Math.abs(download.x - actions.right - tokens.length['space-2'])).toBeLessThanOrEqual(1);
      if (width === 1331) expect(Math.abs(settings.center - actions.center)).toBeLessThanOrEqual(1);
      const plot = page.locator('[data-metric-plot]');
      const trend = plot.getByRole('radio', { name: 'Metric trend', exact: true });
      await trend.focus();
      await trend.press('ArrowRight');
      await expect(plot.locator('[data-distribution="histogram"] canvas').first()).toBeVisible();
      await expect(plot.locator('time')).toHaveAttribute('datetime', new Date(1750000060000).toISOString());
      await plot.getByRole('radio', { name: 'Histogram', exact: true }).press('ArrowRight');
      const heatmap = plot.locator('[data-distribution="heatmap"] canvas').first();
      await expect(heatmap).toBeVisible();
      await expect(page).toHaveURL(/metricView=[^&]*heatmap/u);
      await page.reload();
      await expect(heatmap).toBeVisible();
      expect(await plot.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(
        1
      );
      const wait = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download CSV', exact: true }).click();
      const file = await wait;
      const lines = (await readFile(await file.path(), 'utf8')).split('\r\n');
      expect(lines).toHaveLength(3);
      expect(lines[0]).toMatch(/"histogram_unit","histogram_json"$/u);
      expect(lines[1]).toContain('"buckets"":[]');
      expect(lines[2]).toContain(',"ms","{""count"":""13"",""sum"":""21"",""buckets"":[[3,""-0"",""0"",""2""]');
      await plot.getByText('Metric trend', { exact: true }).click();
      await expect(chart).toBeVisible();
      await expect(heatmap).toHaveCount(0);
    }
  );
}
