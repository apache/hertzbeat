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
import { installBackendContract } from './production-browser-support';
import { receiptScenario } from './visual-receipt-fixtures';

const scope = { serviceName: 'checkout-one', environment: 'staging', start: '1800000000000', end: '1800000001500' };
const url =
  '/observability/services?' + new URLSearchParams({ ...scope, observed: 'true', timeZone: 'UTC' }).toString();
const inventory = '**/api/ingestion/otlp/metrics/inventory?*';
const initial = 'jvm_memory_used_bytes';
const other = 'process_cpu_utilization';

test.beforeEach(async ({ page }) => {
  await installBackendContract(page, { setupComplete: true, authenticated: true });
  await receiptScenario(page, 'register');
});

for (const width of [1331, 390]) {
  test('opens scoped runtime metrics and restores the selected series at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const reads: string[] = [];
    await page.route(inventory, route => {
      const params = Object.fromEntries(new URL(route.request().url()).searchParams);
      expect(params).toMatchObject({ ...scope, runtimeOnly: 'true' });
      reads.push('inventory');
      return route.fulfill({
        json: {
          code: 0,
          data: {
            context: null,
            source: 'greptime-inventory',
            limit: 100,
            truncated: false,
            items: [initial, other].map(metricName => ({ metricName, family: null }))
          }
        }
      });
    });
    await page.route('**/api/ingestion/otlp/metrics/console?*', route => {
      const params = Object.fromEntries(new URL(route.request().url()).searchParams);
      expect(params).toMatchObject({ ...scope, filter: 'service_namespace=""' });
      reads.push(params['query']);
      return route.fulfill({ status: 403, json: { code: 403, msg: 'Denied' } });
    });
    await page.goto(url);
    const toggle = page.locator('summary').filter({ hasText: 'Runtime metrics' });
    const section = toggle.locator('..');
    await expect(toggle).toBeVisible();
    expect(reads).toEqual([]);
    await toggle.press('Enter');
    await expect(section).toContainText('Permission required');
    expect(reads).toEqual(['inventory', initial]);
    await section.locator('.ant-select').click();
    await page.locator('.ant-select-item-option').filter({ hasText: other }).click();
    await expect.poll(() => reads.at(-1)).toBe(other);
    const href = await section.getByRole('link').getAttribute('href');
    const forward = new URL(href!, page.url());
    expect(Object.fromEntries(forward.searchParams)).toMatchObject({ ...scope, query: other });
    const back = new URL(forward.searchParams.get('servicesReturnTo')!, page.url());
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ ...scope, runtimeMetric: other });
    await page.goto(back.href);
    await expect(section).toContainText(other);
    await expect(section).toContainText('Permission required');
    expect(reads.slice(-2)).toEqual(['inventory', other]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  });
}
