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

import { expect, test, type Page } from '@playwright/test';
import { responseGate } from './visual-interactions';
import { prepareVisualPage, settleVisualPage } from './visual-page';

async function newDashboard(page: Page, width: number) {
  await page.setViewportSize({ width, height: 901 });
  await prepareVisualPage(page, 'dashboards', 'en-US');
  await page.route('**/api/signal/dashboard', route => route.fulfill({ json: { code: 0, data: [] } }));
  await page.route('**/api/signal/dashboard-monitors?*', route =>
    route.fulfill({ json: { code: 0, data: [{ id: 11, app: 'linux', name: 'Host', instance: null }] } })
  );
  const catalog = responseGate();
  await page.route('**/api/signal/dashboard-monitors/11/catalog', async route => {
    await catalog.pending;
    await route.fulfill({
      json: {
        code: 0,
        data: [{ key: 'cpu', names: {}, fields: [{ key: 'usage', names: {}, unit: '%' }], dimensions: [] }]
      }
    });
  });
  await page.goto('/observability/dashboards');
  const main = page.getByRole('main');
  await expect(main.getByText('No shared dashboards have been saved.')).toBeVisible();
  await main.getByRole('button', { name: 'New dashboard', exact: true }).press('Enter');
  return { main, catalog };
}

for (const width of [1331, 390]) {
  test(`native and telemetry dashboard shortcuts select the right metric source at ${width}px`, async ({ page }) => {
    const { main, catalog } = await newDashboard(page, width);
    const types = main.getByRole('button', { name: 'Add a metric panel' });
    const add = async (name: string) => {
      await types.press('Enter');
      await page.getByRole('menuitem', { name, exact: true }).click();
    };
    await add('Monitor field · Metric stat');
    const panels = main.locator('[data-panel-id]');
    await expect(panels).toHaveCount(1);
    await expect(panels.getByRole('status')).toContainText('Choose a monitor');
    const pick = async (field: string, value: string) => {
      const input = main.getByRole('combobox', { name: field, exact: true });
      // Enter on a disabled combobox can go to the previously focused field.
      await expect(input).toBeEnabled();
      await input.press('Enter');
      await expect(input).toHaveAttribute('aria-expanded', 'true');
      await page.getByText(value, { exact: true }).filter({ visible: true }).click();
    };
    try {
      await Promise.all([
        page.waitForRequest('**/api/signal/dashboard-monitors/11/catalog'),
        pick('Monitor', 'Host · linux (#11)')
      ]);
      await expect(main.getByRole('combobox', { name: 'Metric group', exact: true })).toBeDisabled();
    } finally {
      catalog.release();
    }
    await pick('Metric group', 'cpu');
    await pick('Metric field', 'usage (%)');
    await expect(panels.getByRole('heading', { name: 'cpu / usage' })).toBeVisible();
    await expect(panels.getByRole('status')).toContainText('Run Query');
    await add('Telemetry (OTLP) · Metric time series');
    await expect(panels).toHaveCount(2);
    await expect(main.getByRole('textbox', { name: 'Metric name', exact: true })).toBeVisible();
    await expect(main.getByRole('combobox', { name: 'Monitor', exact: true })).toHaveCount(0);
    await settleVisualPage(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await main.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
    await expect(panels).toHaveCount(0);
  });
}
