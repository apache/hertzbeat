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
import { prepareVisualPage } from './visual-page';

test('Back keeps the topology URL when the previous monitor catalog resolves late', async ({ page }) => {
  await prepareVisualPage(page, 'monitor-detail', 'en-US');
  const destination = '/topology?depth=1&nodeId=10&environment=production';
  const onOriginalNode = (url: URL) =>
    url.pathname === '/topology' &&
    url.searchParams.get('depth') === '1' &&
    url.searchParams.get('environment') === 'production' &&
    url.searchParams.get('nodeId') === '10' &&
    !url.searchParams.has('history') &&
    !url.searchParams.has('metric');
  // Keep both entries in one document, as when a monitor was opened via client-side navigation.
  await page.addInitScript(previous => {
    if (location.pathname !== '/monitors/7') return;
    const monitor = location.href;
    history.replaceState({ idx: 0, key: 'topology' }, '', previous);
    history.pushState({ idx: 1, key: 'monitor' }, '', monitor);
  }, destination);
  let started = false;
  let release!: () => void;
  const pending = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/api/apps/website/define*', async route => {
    started = true;
    await pending;
    await route.fallback();
  });
  try {
    await page.goto('/monitors/7');
    await expect.poll(() => started).toBe(true);
    await page.goBack();
    await expect(page).toHaveURL(onOriginalNode);
    release();
    await expect(page.getByRole('heading', { name: 'Topology', exact: true })).toBeVisible();
    await expect(page.getByText('checkout-api', { exact: true }).first()).toBeVisible();
    await expect(page.locator('[data-monitor-group]')).toHaveCount(0);
    await expect(page).toHaveURL(onOriginalNode);
  } finally {
    release();
  }
});
