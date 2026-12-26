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
import tokens from '../../src/shared/theme/visual-tokens.json' with { type: 'json' };
import { expectReachable, rect, responseGate } from './visual-interactions';
import { liveLogRow } from './production-browser-support';
import { openVisualPage, prepareVisualPage, readyVisualPage } from './visual-page';

test('a selected log sample opens an interactive editor above the full-width inspector', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openVisualPage(page, 'explore-logs', 'en-US');
  await page.locator('[data-log-index="0"]').first().click();
  const tap = page.getByRole('button', { name: 'Tap to Parse' });
  const inspector = page.getByRole('dialog').filter({ has: tap });
  const sample = inspector.locator('[data-field="body"] [data-log-finding-text]').first();
  await sample.scrollIntoViewIfNeeded();
  await sample.evaluate(element => {
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 4);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const extract = page.getByRole('button', { name: 'Extract selection' });
  await expectReachable(extract);
  await extract.click();
  const editor = page.getByRole('dialog').filter({ has: page.getByLabel('Sample text', { exact: true }) });
  await expect(editor.getByLabel('Sample text', { exact: true })).toHaveValue(/Controlled log/);
  const preview = editor.getByRole('button', { name: 'Preview', exact: true });
  await expect(preview).toBeEnabled();
  await preview.scrollIntoViewIfNeeded();
  await expectReachable(preview);
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);
  await expect(tap).toBeEnabled();
});

const logs = '/explore?signal=logs&timeRange=last-30m&start=1796637600000&end=1796639400000&searchSyntax=structured-v1';

for (const [locale, width] of [
  ['en-US', 1331],
  ['zh-CN', 390]
] as const) {
  test('copies one record or its exact message and preserves selected text in ' + locale, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const missing = await prepareVisualPage(page, 'explore-logs', locale);
    const body = '  支付失败\n' + 'checkout/'.repeat(285) + '\n  last line  ';
    const copied: string[] = [];
    await page.exposeFunction('recordCopy', (value: string) => copied.push(value));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: (window as unknown as { recordCopy: (value: string) => Promise<void> }).recordCopy }
      });
    });
    await page.route('**/api/logs/list?*', async route => {
      const pageSize = Number(new URL(route.request().url()).searchParams.get('pageSize'));
      const row = {
        ...liveLogRow(body),
        logRecordUid: 'log-message',
        timeUnixNano: '1796637900000000000',
        attributes: { 'http.response.status_code': 422, 'error.message': 'Expired test card' }
      };
      return route.fulfill({ json: { code: 0, data: { content: [row], pageSize, totalElements: 1, pageIndex: 0 } } });
    });
    await page.goto(logs);
    await readyVisualPage(page, 'explore-logs');
    await page.locator('[data-log-index="0"]').first().click();
    const en = locale === 'en-US';
    const inspector = page.getByRole('dialog', { name: en ? 'Log details' : '日志详情' });
    const name = en ? 'Message' : '日志内容';
    const message = inspector.getByRole('region', { name });
    await expect(inspector).toBeFocused();
    await expect(inspector.getByText('HTTP 422', { exact: true })).toBeVisible();
    await page.keyboard.press('Control+c');
    await expect.poll(() => copied.length).toBe(1);
    expect(JSON.parse(copied[0])).toMatchObject({ body, severityText: 'INFO' });
    await message.evaluate(node => getSelection()?.selectAllChildren(node));
    await page.keyboard.press('Control+c');
    await page.evaluate(() => getSelection()?.removeAllRanges());
    const view = inspector.getByRole('button', { name: en ? 'View full message' : '查看全文' });
    await view.click();
    const modal = page.getByRole('dialog', { name, exact: true });
    expect(await modal.locator('pre').textContent()).toBe(body);
    await modal.getByRole('button', { name: en ? 'Copy value' : '复制值' }).click();
    await expect.poll(() => copied.slice(1)).toEqual([body]);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(inspector).toBeVisible();
    await expect(view).toBeFocused();
    expect(await inspector.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    expect([...missing]).toEqual([]);
  });

  test('opens query B and selects its rejected token in ' + locale, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const missing = await prepareVisualPage(page, 'explore-logs', locale);
    const comparison = { version: 1, search: 'service:checkout', searchSyntax: 'structured-v1' };
    const analysis = { version: 1, representation: 'table', limit: 20, order: 'count-desc', minCount: 1, comparison };
    let requests = 0;
    await page.route('**/api/logs/analysis/compare', route => {
      const request = route.request().postDataJSON() as { queries: { id: string; search: string }[] };
      expect(request.queries).toContainEqual(expect.objectContaining({ id: 'b', search: comparison.search }));
      requests++;
      return route.fulfill({
        status: 400,
        json: {
          code: 400,
          msg: 'observability_log_filter_invalid',
          data: { source: 'b', syntaxIssue: 'unexpected_token', start: 8, end: 16 }
        }
      });
    });
    await page.goto(logs + '&logAnalysis=' + encodeURIComponent(JSON.stringify(analysis)));
    const review = page.getByRole('button', {
      name: locale === 'en-US' ? 'Review queries and shared filters' : '检查查询与共享筛选'
    });
    await review.press('Enter');
    const dialog = page.getByRole('dialog', { name: locale === 'en-US' ? 'Query comparison' : '查询对比' });
    const editor = dialog.locator('[data-log-comparison-source="b"] [data-log-search-input]');
    await expect(editor).toBeFocused();
    await expect
      .poll(() =>
        editor.evaluate(el => {
          const selection = document.getSelection();
          if (!selection?.rangeCount || !el.contains(selection.anchorNode)) return '';
          const selected = selection.getRangeAt(0).cloneContents();
          // CodeMirror renders an adjacent remove button outside the document text.
          selected.querySelectorAll('button').forEach(button => button.remove());
          return selected.textContent;
        })
      )
      .toBe('checkout');
    await page.keyboard.type('payments');
    await expect(editor).toContainText('service:payments');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(review).toBeFocused();
    expect(requests).toBe(1);
    expect([...missing]).toEqual([]);
  });

  test('log samples disappear after denial and stay hidden until a successful retry in ' + locale, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const missing = await prepareVisualPage(page, 'explore-logs', locale);
    const gate = responseGate();
    let status = 200;
    let sample = 'prior-row';
    await page.route('**/api/logs/list?*', async route => {
      const pageSize = Number(new URL(route.request().url()).searchParams.get('pageSize'));
      if (status !== 200) return route.fulfill({ status, json: { message: 'fixture failure' } });
      if (sample === 'authorized-row') await gate.pending;
      const row = { ...liveLogRow(sample), logRecordUid: sample, timeUnixNano: '1796637900000000000' };
      return route.fulfill({ json: { code: 0, data: { content: [row], pageSize, totalElements: 1, pageIndex: 0 } } });
    });
    await page.goto(logs);
    await readyVisualPage(page, 'explore-logs');
    const refresh = page.getByRole('button', { name: locale === 'en-US' ? 'Refresh' : '刷新', exact: true });
    const panel = page.locator('#explore-panel-logs');
    const prior = panel.locator('[data-log-index]').filter({ hasText: 'prior-row' }).first();
    await expect(prior).toBeVisible();
    const grid = panel.getByRole('grid').filter({ has: page.locator('[data-log-index]') });
    const group = grid.getByRole('rowgroup').filter({ has: page.locator('[data-log-index]') });
    await expect(group).toHaveAttribute('tabindex', '-1');
    await expect(prior).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(prior).not.toHaveAttribute('aria-expanded');
    for (status of [503, 403]) {
      const responded = page.waitForResponse(
        r => new URL(r.url()).pathname === '/api/logs/list' && r.status() === status
      );
      await refresh.click();
      await responded;
      if (status === 503) {
        const results = panel.locator('[data-explore-logs-region="result"]');
        const notice = await rect(results.locator('[data-state=unavailable]').first());
        const tools = await rect(results.locator('[data-signal-result-toolbar]').first());
        expect(Math.abs(tools.y - notice.bottom - tokens.length['space-2'])).toBeLessThanOrEqual(1);
        await expect(prior).toBeVisible();
        await expect(prior).not.toHaveAttribute('aria-haspopup');
        await expect(prior).not.toHaveAttribute('data-hertzbeat-log-trigger');
        await prior.press('Enter');
        await expect(prior).toBeFocused();
        await expect(page.locator('#explore-log-inspector')).toBeHidden();
      } else await expect(panel).not.toContainText('prior-row');
    }
    status = 200;
    sample = 'authorized-row';
    try {
      const pending = page.waitForRequest(r => new URL(r.url()).pathname === '/api/logs/list');
      await refresh.click();
      await pending;
      await expect(panel).not.toContainText('prior-row');
    } finally {
      gate.release();
    }
    const authorized = panel.locator('[data-log-index]').filter({ hasText: sample }).first();
    await expect(authorized).toHaveAttribute('aria-haspopup', 'dialog');
    await authorized.press('Enter');
    await expect(page.locator('#explore-log-inspector')).toBeVisible();
    await expect(panel).not.toContainText('prior-row');
    expect([...missing]).toEqual([]);
  });

  for (const action of ['group', 'graph']) {
    test('uses Enter to ' + action + ' from a log attribute in ' + locale, async ({ page }) => {
      await page.setViewportSize({ width, height: 901 });
      const errors: Error[] = [];
      page.on('pageerror', error => errors.push(error));
      const missing = await prepareVisualPage(page, 'explore-logs', locale);
      const row = {
        ...liveLogRow('checkout'),
        logRecordUid: 'field-shortcut',
        timeUnixNano: '1796637900000000000',
        attributes: { 'event.name': 'checkout' }
      };
      await page.route('**/api/logs/list?*', route => {
        const pageSize = Number(new URL(route.request().url()).searchParams.get('pageSize'));
        return route.fulfill({ json: { code: 0, data: { content: [row], pageSize, totalElements: 1, pageIndex: 0 } } });
      });
      await page.goto(logs);
      await readyVisualPage(page, 'explore-logs');
      await page.locator('[data-log-index]').first().click();
      const name = /^(?:Field actions: |字段操作：)(?:@|attributes\.)event\.name$/u;
      await page.getByRole('button', { name }).first().press('Enter');
      const label =
        action === 'group'
          ? /^(?:Group by @event\.name|按 @event\.name 分组)$/u
          : /^(?:Graph @event\.name|绘制 @event\.name 的图表)$/u;
      await page.getByRole('menuitem', { name: label }).press('Enter');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page).toHaveURL(/logAnalysis=/);
      const analysis: unknown = JSON.parse(new URL(page.url()).searchParams.get('logAnalysis')!);
      const field = 'attribute:event.name';
      expect(analysis).toMatchObject({
        representation: 'timeseries',
        ...(action === 'group' ? { field } : { measure: { field } })
      });
      const settings = page.getByRole('button', { name: /^(Log analysis|日志分析)$/u });
      await expect(settings).toBeFocused();
      await settings.press('Enter');
      const target = action === 'group' ? /^(Group by|分组字段)$/u : /^(Measure field|度量字段)$/u;
      const input = page.getByRole('dialog').getByRole('combobox', { name: target });
      await expect(input).toBeFocused();
      await input.press('ArrowDown');
      await expect(input).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Escape');
      await expect(input).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(settings).toBeFocused();
      expect(new URL(page.url()).searchParams.get('logAnalysis')).toBe(JSON.stringify(analysis));
      expect(errors).toEqual([]);
      expect([...missing]).toEqual([]);
    });
  }
}
