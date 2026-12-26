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
import { prepareVisualPage } from './visual-page';

const traceId = '0123456789abcdef0123456789abcdef';
const singleSpan = 'fedcba9876543210fedcba9876543210';

async function openTrace(page: Page, id: string, locale: string) {
  const missing = await prepareVisualPage(page, 'explore-traces', locale);
  const query = new URLSearchParams({
    signal: 'traces',
    timeRange: 'last-30m',
    start: '1796637600000',
    end: '1796639400000',
    timeZone: 'UTC',
    traceId: id
  });
  await page.goto('/explore?' + query.toString());
  const gantt = page.locator('[data-hertzbeat-gantt]');
  await expect(gantt).toBeVisible();
  await expect(gantt).toContainText('checkout/ingress');
  expect([...missing]).toEqual([]);
  return gantt;
}

for (const id of [singleSpan, traceId]) {
  test('trace-only navigation renders the root of ' + id, async ({ page }) => {
    const gantt = await openTrace(page, id, 'en-US');
    await expect(gantt.getByRole('button', { name: /checkout\/ingress/, pressed: true })).toBeVisible();
  });
}

test('shows per-span HTTP and database evidence without clipping the two longest durations', async ({ page }) => {
  const gantt = await openTrace(page, traceId, 'en-US');
  for (const width of [1331, 900, 390]) {
    await page.setViewportSize({ width, height: 901 });
    const labels = gantt.locator('[data-span-trigger]');
    await expect(labels.nth(0)).toContainText('207');
    await expect(labels.nth(1).locator('[data-icon=database]')).toBeVisible();
    await expect(labels.nth(2)).toContainText('404');
    await expect(labels.nth(3).locator('[data-icon=database]')).toBeVisible();
    const durations = gantt.locator('[data-testid=span-duration-bar] + div');
    for (const [index, value] of ['20s', '19s'].entries()) {
      const duration = durations.nth(index);
      await expect(duration).toHaveText(value);
      await expect(duration).toBeInViewport({ ratio: 0.99 });
      await expect
        .poll(() =>
          duration.evaluate(el => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const text = range.getBoundingClientRect();
            for (let parent = el.parentElement; parent; parent = parent.parentElement) {
              if (getComputedStyle(parent).overflowX === 'visible') continue;
              const left = parent.getBoundingClientRect().left + parent.clientLeft;
              if (text.left < left - 1 || text.right > left + parent.clientWidth + 1) return false;
            }
            return text.width > 0;
          })
        )
        .toBe(true);
    }
  }
});

for (const locale of ['en-US', 'zh-CN']) {
  test('opens the failed span directly and returns focus in ' + locale, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 901 });
    const gantt = await openTrace(page, traceId, locale);
    const copies: string[] = [];
    await page.exposeFunction('storeSpanCopy', (value: string) => copies.push(value));
    await page.evaluate(() => {
      const writeText = (window as unknown as { storeSpanCopy: (value: string) => Promise<void> }).storeSpanCopy;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    });
    const jump = page.getByRole('button', { name: /^(Inspect error detail|定位错误详情)/u });
    const inspector = page.locator('[data-trace-inspector-focus]');
    for (const width of [390, 1331, 900, 390]) {
      await page.setViewportSize({ width, height: 901 });
      await jump.press('Enter');
      await expect(inspector).toBeFocused();
      await expect(inspector.locator('header')).toBeInViewport({ ratio: 0.9 });
      await expect(inspector.locator('[data-span-error-evidence]')).toBeInViewport({ ratio: 0.9 });
      const overflow = await inspector.evaluate(el => {
        const body = el.closest('.ant-drawer-body')!;
        return body.scrollWidth - body.clientWidth;
      });
      expect(overflow).toBeLessThanOrEqual(1);
      const clearance = await inspector.evaluate(el => {
        const style = getComputedStyle(el);
        if (style.outlineStyle === 'none') return 0;
        const box = el.getBoundingClientRect();
        const content = el.querySelector('header')!.getBoundingClientRect();
        const offset = parseFloat(style.outlineOffset);
        const outer = offset + parseFloat(style.outlineWidth);
        for (let parent = el.parentElement; parent; parent = parent.parentElement) {
          if (getComputedStyle(parent).overflowX === 'visible') continue;
          const left = parent.getBoundingClientRect().left + parent.clientLeft;
          if (box.left - outer < left - 1 || box.right + outer > left + parent.clientWidth + 1) return 0;
        }
        return Math.min(content.left - box.left, box.right - content.right) + offset;
      });
      expect(clearance, 'keyboard ring must clear the span text').toBeGreaterThanOrEqual(2);
      const context = page.locator('[data-trace-detail-context]');
      const edge = await inspector.evaluate(el => {
        const css = getComputedStyle(el);
        return el.getBoundingClientRect().top - parseFloat(css.outlineOffset) - parseFloat(css.outlineWidth);
      });
      expect(
        edge - (await context.evaluate(el => el.getBoundingClientRect().bottom)),
        'ring above inspector'
      ).toBeGreaterThanOrEqual(1);
      await expect(inspector.locator('[data-span-error-evidence]')).toContainText('Controlled payment timeout');
      await expect(inspector.locator('header')).toContainText('checkout/payment rejection');
      await expect(page).toHaveURL(/[?&]spanId=1000000000000008(?:&|$)/);
      await inspector.getByRole('button', { name: /Expand span details|展开 Span 详情/ }).press('Enter');
      await expect(gantt).toBeHidden();
      const search = inspector.getByRole('textbox');
      await search.fill('exception.message');
      const json = inspector.getByRole('button', { name: 'JSON', exact: true });
      const copy = inspector.getByRole('button', { name: locale === 'en-US' ? 'Copy span JSON' : '复制 Span JSON' });
      await json.press('Enter');
      await expect(search).toBeDisabled();
      const value = await inspector.locator('pre').innerText();
      expect(JSON.parse(value)).toMatchObject({
        spanId: '1000000000000008',
        startTimeUnixNano: '1796637606000000000'
      });
      const count = copies.length;
      await page.keyboard.press('Tab');
      await expect(copy).toBeFocused();
      await copy.press('Enter');
      await expect.poll(() => copies.length).toBe(count + 1);
      expect(copies[count]).toBe(value);
      expect(await inspector.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      const boxes = await Promise.all([search, json, copy].map(item => item.boundingBox()));
      const heights = boxes.map(box => box!.height);
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
      const centers = boxes.map(box => box!.y + box!.height / 2);
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
      await json.press('Enter');
      await expect(search).toBeEnabled();
      await expect(search).toHaveValue('exception.message');
      await expect(inspector.getByText('attributes.exception.message', { exact: true })).toBeVisible();
      await inspector.getByRole('button', { name: /Show waterfall|显示瀑布图/ }).press('Enter');
      await expect(gantt).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(inspector).toBeHidden();
      await expect(jump).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
  });
}
