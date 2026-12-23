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
import { prepareVisualPage, readyVisualPage } from './visual-page';
import { configurationBodies } from './visual-configuration-fixtures';

for (const width of [390, 1331]) {
  test('keyboard handoff from service bindings restores the selected filters at ' + width + 'px', async ({ page }) => {
    const missing = await prepareVisualPage(page, 'entity-detail', 'en-US');
    await page.setViewportSize({ width, height: 901 });
    const fixture = configurationBodies['/api/entities/7/detail'] as { entity: Record<string, unknown> };
    const identity = { identityType: 'manual', identityKey: 'service.name', identityValue: 'checkout' };
    await page.route('**/api/i18n/en-US', r => r.fulfill({ json: { code: 0, data: {} } }));
    const writes: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/api/monitor'))
        writes.push(request.url());
    });
    await page.route('**/api/entities/7/detail', r =>
      r.fulfill({ json: { code: 0, data: { ...fixture, entity: { ...fixture.entity, identities: [identity] } } } })
    );
    await page.route('**/api/apps/hierarchy?*', r =>
      r.fulfill({ json: { code: 0, data: [{ category: 'http', value: 'website', label: 'Website' }] } })
    );
    const origin = '/entities/7?monitorApp=website&monitorStatus=3#entity-monitors';
    await page.goto(origin);
    await readyVisualPage(page, 'entity-detail');
    const section = page.locator('#entity-monitors');
    const create = section.getByRole('link', { name: 'Create monitor' });
    await expect(create).toBeVisible();
    await create.focus();
    await expect(create).toBeFocused();
    await create.press('Enter');
    const picker = page.getByRole('dialog');
    await picker.getByRole('button', { name: 'Website', exact: true }).press('Enter');
    const main = page.getByRole('main');
    await expect(main.locator('input[value="service.name"]')).toBeVisible();
    await expect(main.locator('input[value="checkout"]')).toBeEditable();
    await expect(main.getByPlaceholder('example.test')).toHaveValue('');
    await main.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
    await expect(section).toBeFocused();
    await expect(create).toBeInViewport();
    const { pathname, search, hash } = new URL(page.url());
    expect(pathname + search + hash).toBe(origin);
    expect(writes).toEqual([]);
    expect([...missing]).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  });
}
