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

const scope = {
  serviceName: 'checkout-one',
  environment: 'staging',
  start: '1800000000000',
  end: '1800000001500',
  timeZone: 'UTC'
};
const url = '/observability/services?' + new URLSearchParams({ ...scope, observed: 'true' }).toString();

for (const mode of ['register', 'review'] as const) {
  test('service detail ' + mode + ' keeps registration bound to the chosen deployment', async ({ page }) => {
    await installBackendContract(page, { setupComplete: true, authenticated: true });
    const calls = await receiptScenario(page, mode);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(url);
    const main = page.getByRole('main');
    const action = main.getByRole('button', { name: 'Register observed services', exact: true });
    await expect(main.getByRole('button', { name: 'Change catalog assignment' })).toBeVisible();
    expect(calls).toEqual([]);
    if (mode === 'review') {
      await expect(action).toHaveCount(0);
      return;
    }
    await expect(action).toBeVisible();
    const pending = page.waitForRequest('**/api/entities/services/observations/register/preview');
    await action.press('Enter');
    expect((await pending).postDataJSON()).toEqual({
      serviceName: scope.serviceName,
      environment: scope.environment,
      start: Number(scope.start),
      end: Number(scope.end),
      serviceSelection: 'deployment'
    });
    const confirm = page.getByRole('dialog').getByRole('button', { name: 'Register selection (1)' });
    await expect(confirm).toBeEnabled();
    expect(calls).toEqual(['preview']);
    await confirm.click();
    const record = main.getByRole('link', { name: 'Open resource details', exact: true }).first();
    await expect(record).toHaveAttribute('href', /deployment=observed/u);
    const link = new URL((await record.getAttribute('href'))!, page.url());
    const origin = new URL(link.searchParams.get('returnTo')!, page.url());
    expect(Object.fromEntries(origin.searchParams)).toMatchObject({ ...scope, observed: 'true' });
    expect(Object.fromEntries(link.searchParams)).toMatchObject({ ...scope, deployment: 'observed' });
    await expect(action).toHaveCount(0);
    expect(calls).toEqual(['preview', 'apply']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  });
}
