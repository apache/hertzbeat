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

import { expect, test, type Locator } from '@playwright/test';
import { openVisualPage, settleVisualPage } from './visual-page';
import { resize, responseGate } from './visual-interactions';

async function expectChoice(radio: Locator) {
  await expect(radio).toBeChecked();
  await expect(radio).toBeFocused();
  const label = radio.locator('xpath=ancestor::label[1]');
  await expect(label).toBeInViewport({ ratio: 0.99 });
  expect(
    await label.evaluate(el => {
      const style = getComputedStyle(el);
      return (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 1) || style.boxShadow !== 'none';
    })
  ).toBe(true);
}

for (const id of ['explore-traces', 'explore-spans']) {
  test('keeps list and group focus, facet inputs and visible results for ' + id, async ({ page }) => {
    await openVisualPage(page, id, 'en-US');
    const panel = page.locator('#explore-panel-traces');
    const filters = panel.locator('[data-trace-filter-rail]');
    const search = filters.getByRole('textbox', { name: /^Search returned values/ });
    const toggle = panel.locator('button[aria-controls=explore-trace-filters]');
    const result = panel.locator('[data-explore-region=results]');
    const view = result.locator('[data-trace-view-toolbar]');
    const list = view.getByRole('radio', { name: 'List', exact: true });
    const groups = view.getByRole('radio', { name: 'Groups', exact: true });
    for (const width of [1331, 900, 390]) {
      await resize(page, width);
      await search.fill('check');
      if (width <= 900) {
        const [first, second] = await Promise.all([filters.boundingBox(), result.boundingBox()]);
        expect(second!.y - first!.y - first!.height).toBeGreaterThanOrEqual(7);
        expect(second!.height).toBeGreaterThanOrEqual(360);
      }
      await list.scrollIntoViewIfNeeded();
      await list.press('ArrowRight');
      await expect(result.locator('[data-trace-groups] tbody tr').first()).toBeVisible();
      await settleVisualPage(page);
      await expectChoice(groups);
      await toggle.press('Enter');
      await expect(filters).toBeHidden();
      await toggle.press('Space');
      await expect(search).toHaveValue('check');
      await groups.scrollIntoViewIfNeeded();
      await groups.press('ArrowLeft');
      await expect(result.locator('[data-trace-results]')).toBeVisible();
      await settleVisualPage(page);
      await expectChoice(list);
      await expect(search).toHaveValue('check');
    }
  });
}

test('the primary trace response leaves keyboard focus in the filters', async ({ page }) => {
  await openVisualPage(page, 'explore-traces', 'en-US');
  const gate = responseGate();
  await page.route(
    '**/api/traces/list?*',
    async route => {
      await gate.pending;
      await route.fallback();
    },
    { times: 1 }
  );
  const result = page.locator('[data-trace-results] [role=gridcell]').first();
  const search = page.locator('[data-trace-filter-rail]').getByRole('searchbox');
  try {
    await page.reload();
    await expect(page.locator('[data-trace-view-toolbar]')).toBeVisible();
    await expect(result).toHaveCount(0);
    await search.fill('service');
  } finally {
    gate.release();
  }
  await expect(result).toBeVisible();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('service');
});

for (const kind of ['permission', 'transport'] as const) {
  test('retains view controls and reports the main ' + kind + ' failure without span results', async ({ page }) => {
    await openVisualPage(page, 'explore-spans', 'en-US');
    await page.route('**/api/traces/spans?*', route => route.abort('failed'));
    await page.route('**/api/traces/list?*', route =>
      kind === 'permission' ? route.fulfill({ status: 403, json: { code: 403, msg: 'Denied' } }) : route.abort('failed')
    );
    await page.reload();
    const result = page.locator('#explore-panel-traces [data-explore-region=results]');
    const view = result.locator('[data-trace-view-toolbar]');
    const message =
      kind === 'permission'
        ? 'Your account does not have permission to open this page.'
        : 'The signal request could not reach the backend.';
    await expect(result.getByText(message)).toBeVisible();
    await expect(view.getByRole('radio', { name: 'List', exact: true })).toBeChecked();
    await expect(view.getByRole('combobox', { name: 'Query population' })).toBeVisible();
    await expect(result.getByRole('table')).toHaveCount(0);
    await expect(result.locator('[data-signal-result-summary]')).toHaveCount(0);
  });
}
