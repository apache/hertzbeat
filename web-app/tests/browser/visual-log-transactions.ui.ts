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
import { liveLogRow } from './production-browser-support';
import { openVisualPage, prepareVisualPage, settleVisualPage } from './visual-page';
import { rect, resize, responseGate } from './visual-interactions';
const field = { id: 'attribute:order', source: 'attribute', key: 'order' };
const config = {
  version: 2,
  field,
  limit: 20,
  order: 'related-count-desc',
  startQuery: '@phase:begin',
  endQuery: '@phase:end'
};
const ids = ['a'.repeat(64), 'b'.repeat(64)];
const identity = 'same-order';
function batch(window: { start: number; end: number }) {
  const items = ids.map((id, i) => {
    const time = String(BigInt(window.start + i * 1000) * 1000000n + 45n);
    return {
      identity,
      instance: { id, startObserved: true, endObserved: true },
      seedCount: 1,
      relatedCount: 1,
      firstTimeUnixNano: time,
      lastTimeUnixNano: time,
      durationNanos: '0',
      maximumSeverity: 'INFO'
    };
  });
  return {
    window,
    request: config,
    seedLogCount: 2,
    usableSeedLogCount: 2,
    oversizedSeedLogCount: 0,
    otherExcludedSeedLogCount: 0,
    unboundedSeedLogCount: 0,
    transactionCount: 2,
    relatedLogCount: 2,
    truncated: false,
    items
  };
}
async function checkNestedLogDismissal(page: Page) {
  const drawer = page.getByRole('dialog');
  const row = drawer.getByRole('button', { name: 'Related INFO event' });
  await row.click();
  const selected = page.getByRole('dialog', { name: 'Log details' });
  const message = selected.getByRole('button', { name: 'View full message' });
  await message.click();
  const modal = page.getByRole('dialog', { name: 'Message', exact: true });
  await expect(modal.locator('pre')).toHaveText('Related INFO event');
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  await expect(message).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(selected).toBeHidden();
  await expect(row).toBeFocused();
  await row.click();
  await expect(selected).toBeFocused();
  await expect.poll(async () => (await rect(selected)).x).toBeGreaterThanOrEqual(32);
  await expect
    .poll(() => selected.evaluate(element => element.scrollWidth - element.clientWidth))
    .toBeLessThanOrEqual(1);
  await page.locator('[data-log-inspector-backdrop]').click({ position: { x: 12, y: 110 } });
  await expect(selected).toBeHidden();
  await expect(row).toBeFocused();
}

for (const width of [1331, 390])
  test('separates log occurrences that share an identity at ' + width + 'px', async ({ page }) => {
    await prepareVisualPage(page, 'explore-logs', 'en-US');
    await page.setViewportSize({ width, height: 901 });
    const requests: URLSearchParams[] = [],
      seen: string[] = [];
    await page.route(
      url => url.pathname.startsWith('/api/logs/transactions'),
      route => {
        const { pathname, searchParams } = new URL(route.request().url());
        const window = { start: Number(searchParams.get('start')), end: Number(searchParams.get('end')) };
        requests.push(searchParams);
        if (pathname.endsWith('/detail')) {
          const instanceId = searchParams.get('transactionInstanceId')!;
          const qualified = instanceId === ids[0];
          const row = {
            ...liveLogRow('Related INFO event'),
            logRecordUid: 'row-1',
            timeUnixNano: String(BigInt(window.start) * 1_000_000n + 45n),
            attributes: { order: identity },
            droppedAttributesCount: 0,
            traceFlags: 0
          };
          seen.push(instanceId);
          const data = {
            window,
            field,
            identity,
            instanceId,
            qualified,
            total: qualified ? 1 : null,
            rows: qualified ? [row] : [],
            offset: 0,
            limit: 20,
            sort: searchParams.get('sort')
          };
          return route.fulfill({ json: { code: 0, data } });
        }
        return route.fulfill({ json: { code: 0, data: batch(window) } });
      }
    );
    await page.goto('/explore?signal=logs&searchSyntax=structured-v1&timeRange=last-30m');
    await page.getByRole('button', { name: 'Transactions', exact: true }).click();
    const drawer = page.getByRole('dialog');
    const start = drawer.getByPlaceholder('@event:started'),
      end = drawer.getByPlaceholder('@event:finished');
    const confirm = drawer.getByRole('button', { name: 'Confirm' });
    const input = drawer.getByPlaceholder('attribute:requestId');
    await input.fill(field.id);
    await start.fill(' ');
    await expect(confirm).toBeDisabled();
    await start.fill(config.startQuery);
    await end.fill(config.endQuery);
    const bounds = await Promise.all([input, start, end].map(rect));
    for (const box of bounds) {
      expect(Math.abs(box.x - bounds[0].x)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.height - bounds[0].height)).toBeLessThanOrEqual(1);
    }
    expect(requests).toHaveLength(0);
    await confirm.click();
    await expect(drawer).not.toBeVisible();
    await page.getByRole('button', { name: 'Query', exact: true }).first().click();
    const orders = page.getByRole('button', { name: JSON.stringify(identity), exact: true });
    await expect(orders).toHaveCount(2);
    await resize(page, width);
    for (const i of [0, 1]) {
      const entry = orders.nth(i);
      await entry.focus();
      await entry.press('Enter');
      if (i === 0) {
        await checkNestedLogDismissal(page);
      } else {
        await expect(drawer.getByText(/no longer has logs matching/)).toBeVisible();
      }
      expect(seen[i]).toBe(ids[i]);
      if (width === 1331 && i === 0)
        await page.locator('[data-log-representations]').getByText('Show as', { exact: true }).click();
      else await page.keyboard.press('Escape');
      await expect(drawer).not.toBeVisible();
      await expect(entry).toBeFocused();
    }
    expect(seen).toEqual(ids);
    for (const request of requests) {
      expect(request.get('transactionStartQuery')).toBe(config.startQuery);
      expect(request.get('transactionEndQuery')).toBe(config.endQuery);
      expect(request.get('transactionVersion')).toBe('2');
    }
  });

for (const locale of ['en-US', 'zh-CN']) {
  test('restores the transaction entry after leaving Patterns in ' + locale, async ({ page }) => {
    const zh = locale === 'zh-CN';
    await page.setViewportSize({ width: zh ? 390 : 1331, height: 901 });
    await openVisualPage(page, 'explore-logs', locale);
    const workspace = page.getByRole('main');
    const transactions = workspace.getByRole('button', { name: zh ? '事务' : 'Transactions', exact: true });
    const patterns = workspace.getByRole('button', { name: zh ? /^模\s*式$/ : 'Patterns', exact: true });
    const fields = workspace.getByRole('button', { name: zh ? /^字\s*段$/ : 'Fields', exact: true });
    const submit = workspace.getByRole('button', { name: zh ? /^查\s*询$/ : 'Query', exact: true });
    await expect(transactions).toBeVisible();
    await patterns.click();
    await expect(patterns).toHaveAttribute('aria-pressed', 'true');
    await submit.click();
    await page.waitForURL(url => url.searchParams.get('logAggregation') === 'patterns');
    await settleVisualPage(page);
    await expect(transactions).toHaveCount(0);
    await fields.click();
    await expect(fields).toHaveAttribute('aria-pressed', 'true');
    await submit.click();
    await page.waitForURL(url => url.searchParams.get('logAggregation') === 'fields');
    await settleVisualPage(page);
    await transactions.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(transactions).toBeFocused();
  });
}

for (const width of [1331, 390]) {
  test(
    'keeps Transactions under the pointer during a source availability response at ' + width + 'px',
    async ({ page }) => {
      await prepareVisualPage(page, 'explore-logs', 'en-US');
      await page.setViewportSize({ width, height: 901 });
      const gate = responseGate();
      await page.route(
        url => url.pathname === '/api/telemetry/sources',
        async route => {
          await gate.pending;
          await route.fallback();
        }
      );
      const trigger = page.getByRole('button', { name: 'Transactions', exact: true });
      const hint = 'Self telemetry is not configured. Configure its database and workspace first.';
      try {
        await page.goto('/explore?signal=logs&searchSyntax=structured-v1&timeRange=last-30m');
        await page.evaluate(() => document.fonts.ready);
        await trigger.hover();
        const before = await rect(trigger);
        await page.mouse.move(before.x + before.width / 2, before.center);
        await page.mouse.down();
        gate.release();
        await page.getByText(hint, { exact: true }).first().waitFor({ state: 'attached' });
        await settleVisualPage(page);
        const after = await rect(trigger);
        expect(Math.abs(after.center - before.center)).toBeLessThanOrEqual(1);
        expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
      } finally {
        gate.release();
        await page.mouse.up();
      }
      await expect(page.getByRole('dialog').getByPlaceholder('attribute:requestId')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      const source = page.getByRole('combobox', { name: 'Telemetry source' });
      await expect(source).toHaveAccessibleDescription(hint);
      await source.focus();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('status').filter({ hasText: hint })).toBeVisible();
      await resize(page, width);
    }
  );
}
