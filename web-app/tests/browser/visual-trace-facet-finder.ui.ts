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

import tokens from '../../src/shared/theme/visual-tokens.json' with { type: 'json' };
import { test, expect } from '@playwright/test';
import { openVisualPage, settleVisualPage } from './visual-page';
import { rect, resize } from './visual-interactions';

for (const locale of ['en-US', 'zh-CN']) {
  const zh = locale === 'zh-CN';
  test('search, hide and restore trace fields without submitting a draft in ' + locale, async ({ page }) => {
    await openVisualPage(page, 'explore-spans', locale);
    const rail = page.locator('[data-trace-filter-rail]');
    const panel = page.locator('#explore-panel-traces');
    const find = rail.getByRole('searchbox');
    const status = rail.getByRole('button', { name: zh ? 'HTTP 状态码' : 'HTTP status', exact: true });
    const action = rail.getByRole('button', { name: /^(Field actions|字段操作).*HTTP/ });
    const before = page.url();
    for (const width of [390, 1331]) {
      await resize(page, width);
      await find.fill('Http');
      await find.press('Enter');
      await expect(status).toBeVisible();
      const a = await rect(status),
        b = await rect(action);
      expect(Math.abs(a.center - b.center)).toBeLessThanOrEqual(1);
      expect(b.x - a.right).toBeGreaterThanOrEqual(3);
      const height = tokens.length[width <= 700 ? 'control-height-touch' : 'control-height-regular'];
      expect([a.height, b.height]).toEqual([height, height]);
      await action.press('Enter');
      await page.getByRole('menuitem', { name: /Hide facet|隐藏筛选字段/ }).click();
      await expect(find).toBeFocused();
      await expect(status).toHaveCount(0);
      await rail.getByRole('button', { name: /Restore hidden fields|显示已隐藏/ }).press('Enter');
      await expect(find).toBeFocused();
      await expect(find).toHaveValue('Http');
      await status.press('Enter');
      await expect(rail.locator('#explore-trace-status')).toBeFocused();
      await expect(rail.locator('input[inputmode=numeric]')).toHaveCount(2);
      await find.clear();
      await rail.getByRole('button', { name: zh ? '耗时' : 'Duration', exact: true }).press('Enter');
      await expect(rail.locator('#explore-min-duration')).toBeFocused();
      expect(await rail.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    expect(page.url()).toBe(before);
    await action.click();
    await page.getByRole('menuitem', { name: /Add as column|添加为列/ }).click();
    await expect(panel.locator('th[data-column-id=httpStatus]')).toBeVisible();
    await action.click();
    await page.getByRole('menuitem', { name: /Remove column|移除此列/ }).click();
    await expect(panel.locator('th[data-column-id=httpStatus]')).toHaveCount(0);
  });

  test('trace facet searches and grouping preserve the population and applied query in ' + locale, async ({ page }) => {
    await openVisualPage(page, 'explore-spans', locale);
    const rail = page.locator('[data-trace-filter-rail]');
    const service = rail.getByRole('button', { name: zh ? '服务' : 'Service', exact: true });
    await expect(service).toHaveAttribute('aria-expanded', 'true');
    const search = rail.getByRole('textbox', { name: /^(Search returned values|搜索已返回的值)/ });
    await search.fill('no hits');
    await search.press('Enter');
    await expect(rail.getByText(/No matching values|没有匹配的值/)).toBeVisible();
    await search.fill('CHECK');
    const value = rail.getByRole('button', { name: /Toggle value checkout|切换值checkout/ });
    await value.click();
    await expect(rail.getByRole('button', { name: /Remove value checkout|移除值checkout/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await service.press('Space');
    await expect(service).toHaveAttribute('aria-expanded', 'false');
    await rail.getByRole('button', { name: zh ? '操作' : 'Operation', exact: true }).press('Enter');
    await expect(search).toHaveValue('');
    await rail.getByRole('button', { name: /^(Field actions|字段操作).*(Operation|：操作)$/ }).click();
    await page.getByRole('menuitem', { name: /Group by Operation|按 操作 分组/ }).click();
    await settleVisualPage(page);
    const groups = page.locator('[data-trace-groups]');
    await expect(groups.locator('tbody tr').first()).toContainText('checkout');
    await expect(groups.getByRole('alert')).toHaveCount(0);
    const url = new URL(page.url());
    expect(url.searchParams.get('traceView')).toContain('"groupBy":"operationName"');
    expect(url.searchParams.get('traceView')).toContain('"population":"matched_spans"');
    expect(url.searchParams.has('resourceFilter')).toBe(false);
  });
}
