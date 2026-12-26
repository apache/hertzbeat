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
import { openVisualPage, settleVisualPage } from './visual-page';
import { rect, resize } from './visual-interactions';

for (const locale of ['en-US', 'zh-CN']) {
  test('log scope stays local until query and keeps the fixed window in ' + locale, async ({ page }) => {
    const english = locale === 'en-US';
    await openVisualPage(page, 'explore-logs', locale);
    const search = page.locator('[data-explore-logs-region=search]');
    const toggle = search.getByRole('button', { name: english ? 'Add filters' : '添加筛选条件', exact: true });
    const service = search.getByRole('textbox', { name: english ? 'Service name' : '服务名称', exact: true });
    const env = search.getByRole('textbox', { name: english ? 'Environment' : '环境', exact: true });
    const noise = search.getByRole('checkbox', { name: english ? 'Hide noise logs' : '隐藏噪声日志' });
    const internal = search.getByRole('checkbox', { name: english ? 'Hide infrastructure logs' : '隐藏基础设施日志' });
    const query = search.getByRole('button', { name: english ? 'Query' : '查询', exact: true });
    const applied = page.getByText(english ? 'Service: checkout' : '服务：checkout', { exact: true });
    const reads: URL[] = [];
    page.on('request', req => {
      const url = new URL(req.url());
      if (url.pathname === '/api/logs/list') reads.push(url);
    });
    const before = new URL(page.url());
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.press('Enter');
    await expect(internal).not.toBeChecked();
    await service.fill('checkout');
    await service.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(service).toBeHidden();
    await toggle.press('Space');
    await expect(service).toHaveValue('checkout');
    await env.fill('production');
    await noise.press('Space');
    for (const width of [1331, 900, 390]) {
      await resize(page, width);
      await expect(noise).toBeChecked();
      await expect(service).toHaveValue('checkout');
      const primary = await rect(query);
      const [a, b] = await Promise.all([rect(service), rect(env)]);
      expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(a.center - b.center) <= 1 || Math.abs(a.x - b.x) <= 1).toBe(true);
      expect(Math.abs((await rect(toggle)).height - primary.height)).toBeLessThanOrEqual(1);
      expect(await search.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await toggle.press('Enter');
      await expect(toggle).toBeFocused();
      await expect(service).toBeHidden();
      await toggle.press('Enter');
      await expect(service).toHaveValue('checkout');
    }
    await expect(page).toHaveURL(before.toString());
    expect(reads).toHaveLength(0);
    await query.click();
    await expect.poll(() => reads.length).toBe(1);
    await settleVisualPage(page);
    const current = new URL(page.url());
    for (const url of [current, reads[0]]) {
      expect(url.searchParams.get('start')).toBe(before.searchParams.get('start'));
      expect(url.searchParams.get('end')).toBe(before.searchParams.get('end'));
      expect(url.searchParams.get('serviceName')).toBe('checkout');
      expect(url.searchParams.get('environment')).toBe('production');
      expect(url.searchParams.get('hideNoise')).toBe('true');
      expect(url.searchParams.has('hideInternal')).toBe(false);
    }
    await expect(applied).toHaveCount(0);
    await service.fill('billing');
    await expect(applied).toBeVisible();
    await search.getByRole('button', { name: english ? 'Reset changes' : '重置修改' }).click();
    await expect(service).toHaveValue('checkout');
    await expect(applied).toHaveCount(0);
    await toggle.press('Enter');
    await expect(applied).toBeVisible();
    expect(reads).toHaveLength(1);
  });
}

test('clicking Query after a complete search submits one request in the original window', async ({ page }) => {
  await openVisualPage(page, 'explore-logs', 'en-US');
  const form = page.locator('form[data-explore-query-form]');
  const command = form.locator('[data-log-command-fields]');
  const run = command.getByRole('button', { name: 'Query', exact: true });
  const input = command.locator('[contenteditable=true]').first();
  await expect(page.getByRole('button', { name: 'Query', exact: true })).toHaveCount(1);
  await expect(form).toHaveCount(1);
  await expect(run).toHaveAttribute('type', 'submit');
  const before = new URL(page.url());
  const reads: URL[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/logs/list' && url.searchParams.get('pageSize') !== '1000') reads.push(url);
  });
  await page.evaluate(() => {
    document.addEventListener(
      'submit',
      event => {
        if (event.target instanceof HTMLFormElement && event.target.matches('[data-explore-query-form]')) {
          const root = document.documentElement;
          root.dataset.submits = String(Number(root.dataset.submits ?? 0) + 1);
        }
      },
      true
    );
  });
  await input.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText('service:checkout');
  await expect(input).toHaveText('service:checkout');
  await expect(input).toBeFocused();
  expect(reads).toEqual([]);
  await run.click();
  await expect.poll(() => new URL(page.url()).searchParams.get('query')).toBe('service:checkout');
  await expect.poll(() => reads.length).toBe(1);
  await expect(page.locator('html')).toHaveAttribute('data-submits', '1');
  expect(reads[0].searchParams.get('search')).toBe('service:checkout');
  for (const key of ['start', 'end']) {
    expect(before.searchParams.get(key)).not.toBeNull();
    expect(reads[0].searchParams.get(key)).toBe(before.searchParams.get(key));
  }
});
