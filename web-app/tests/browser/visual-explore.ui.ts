/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import tokens from '../../src/shared/theme/visual-tokens.json' with { type: 'json' };
import { openMetric } from './production-metric-chart-fixture';
import { longMetric, longName } from './production-workbench-layout-fixtures';
import { focusIssues } from './visual-focus';
import { inspectGeometry } from './visual-geometry';
import { expectReachable, rect, resize } from './visual-interactions';
import { measureResults } from './visual-measurements';
import { openVisualPage, settleVisualPage } from './visual-page';
import { checkActionSurface, checkLegibility } from './visual-styles';

test.describe.configure({ mode: 'parallel' });

const toolbar = '[data-signal-result-toolbar]';
const exportButton = 'button:has([data-result-export-label])';
const facets = 'button:has([data-facet-toggle-label])';

async function download(page: Page, format: 'CSV' | 'JSON', scope: 'page' | 'results' | 'all-matches' | 'results-all') {
  const trigger = page.locator(toolbar).locator(exportButton);
  await trigger.click();
  const label = scope === 'page' ? 'Current page' : scope === 'results' ? 'Returned results' : 'All matches';
  const choice = page.getByRole('menuitem', {
    name: label + ' · ' + (format === 'CSV' ? 'CSV' : 'Source JSON'),
    exact: true
  });
  await expectReachable(choice);
  await expect
    .poll(async () => {
      const buttonBox = await rect(trigger);
      const menuBox = await rect(page.getByRole('menu'));
      const gap = Math.min(Math.abs(menuBox.y - buttonBox.bottom), Math.abs(buttonBox.y - menuBox.bottom));
      const overlap = Math.min(menuBox.right, buttonBox.right) - Math.max(menuBox.x, buttonBox.x);
      return overlap > 0 ? gap : Infinity;
    })
    .toBeLessThanOrEqual(tokens.length['space-3']);
  const [file] = await Promise.all([page.waitForEvent('download'), choice.click()]);
  await expect(choice).toBeHidden();
  const filenameScope = scope === 'page' ? 'page-1' : scope;
  expect(file.suggestedFilename()).toBe('hertzbeat-logs-' + filenameScope + '.' + format.toLowerCase());
  return readFile(await file.path(), 'utf8');
}

// An expanding actions container can separate adjacent buttons for one or more
// frames, even when the final layout has the correct gap.
async function trackActionGaps(page: Page, width: number) {
  return page.evaluateHandle(
    ({ toolbar, exportButton, width }) => {
      const gaps: number[] = [];
      let frame: number;
      function sample() {
        frame = requestAnimationFrame(sample);
        if (innerWidth !== width) return;
        const bar = document.querySelector(toolbar);
        const save = bar?.querySelector(exportButton)?.getBoundingClientRect();
        const settings = Array.from(bar?.querySelectorAll('button') ?? [])
          .find(button => /^(Options|选项)$/u.test(button.textContent?.trim() ?? ''))
          ?.getBoundingClientRect();
        if (!save?.height || !settings?.height) return;
        gaps.push(settings.y >= save.bottom ? settings.y - save.bottom : settings.x - save.right);
      }
      frame = requestAnimationFrame(sample);
      return () => {
        cancelAnimationFrame(frame);
        return gaps;
      };
    },
    { toolbar, exportButton, width }
  );
}

for (const locale of ['zh-CN', 'en-US']) {
  test('log export and options remain adjacent when the result pane changes width in ' + locale, async ({ page }) => {
    await openVisualPage(page, 'explore-logs', locale);
    const bar = page.locator(toolbar);
    const options = bar.getByRole('button', { name: /^(Options|选项)$/u });
    const filter = bar.locator(facets);
    for (const width of [1331, 900, 390, 1600]) {
      const samples = await trackActionGaps(page, width);
      await resize(page, width);
      const gaps = await samples.evaluate(stop => stop());
      await samples.dispose();
      expect(gaps.length).toBeGreaterThan(0);
      for (const gap of gaps) {
        expect(Math.abs(gap - tokens.length['space-2']), 'resizing to ' + String(width)).toBeLessThanOrEqual(1);
      }
      for (let toggle = 0; toggle < 2; toggle++) {
        const download = bar.locator(exportButton);
        await expect(download).toBeVisible();
        await expect(options).toBeVisible();
        // Keyboard focus can scroll the viewport between two Playwright calls.
        // Read both actions in the same frame, including when they wrap.
        const { save, settings } = await download.or(options).evaluateAll((buttons, selector) => {
          function box(button: Element | undefined) {
            if (!button) throw new Error('Missing result action');
            const { x, y, right, bottom, height } = button.getBoundingClientRect();
            return { x, y, right, bottom, center: y + height / 2 };
          }
          return {
            save: box(buttons.find(el => el.matches(selector))),
            settings: box(buttons.find(el => !el.matches(selector)))
          };
        }, exportButton);
        const stacked = settings.y >= save.bottom;
        const gap = stacked ? settings.y - save.bottom : settings.x - save.right;
        if (width >= 1331) expect(stacked).toBe(false);
        if (!stacked) expect(Math.abs(save.center - settings.center)).toBeLessThanOrEqual(1);
        expect(Math.abs(gap - tokens.length['space-2']), 'action gap at ' + String(width)).toBeLessThanOrEqual(1);
        const expanded = await filter.getAttribute('aria-expanded');
        await filter.press('Enter');
        await expect(filter).toHaveAttribute('aria-expanded', expanded === 'true' ? 'false' : 'true');
        await settleVisualPage(page);
      }
    }
  });
}

test('log add menu accepts the first press without moving the selected reference action', async ({ page }) => {
  await openVisualPage(page, 'explore-logs', 'en-US');
  const title = 'Join with reference table';
  const trigger = page.locator('[data-log-add-actions]').getByRole('button', { name: 'Add', exact: true });
  const action = page.getByRole('menuitem', { name: title });
  const heights = page.evaluate(async name => {
    const samples: number[] = [];
    const start = performance.now();
    do {
      await new Promise(requestAnimationFrame);
      const item = Array.from(document.querySelectorAll('[role="menuitem"]')).find(el => el.textContent === name);
      if (item) samples.push(item.getBoundingClientRect().height);
    } while (performance.now() - start < 500 || (!samples.length && performance.now() - start < 3000));
    return samples;
  }, title);
  await trigger.press('Enter');
  await expect(action).toBeVisible();
  const painted = await heights;
  expect(painted.length).toBeGreaterThan(0);
  expect(Math.max(...painted) - Math.min(...painted)).toBeLessThanOrEqual(1);
  await action.click();
  await expect(page.getByRole('group', { name: title })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove join' })).toBeEnabled();
});

for (const directory of [false, true]) {
  test(
    'changes log analysis without leaving the previous result active in the same click, directory ' + String(directory),
    async ({ page }) => {
      await openVisualPage(page, 'explore-logs', 'en-US');
      if (directory) {
        await page.locator('[data-signal-view-trigger]:visible').press('Enter');
        await expect(page.getByRole('complementary', { name: 'Views' })).toBeVisible();
      }
      const bar = page.locator('[data-log-representations]');
      const choice = bar.getByRole('button', { name: 'Table', exact: true });
      await expect(page.locator('[data-log-index]').first()).toBeVisible();
      const after = await choice.evaluate(button => {
        if (!(button instanceof HTMLButtonElement)) throw new Error('Expected a representation button');
        button.click();
        return {
          selected: button.getAttribute('aria-pressed'),
          previous: document.querySelectorAll('[data-log-index]').length,
          directory: location.hash
        };
      });
      expect(after).toEqual({ selected: 'true', previous: 0, directory: directory ? '#saved-queries' : '' });
      await expect(page.locator('tbody td[data-log-stat]').first()).toHaveText('65,415');
      const logs = bar.getByRole('button', { name: 'Logs', exact: true });
      await logs.press('Enter');
      await expect(logs).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('[data-log-index]').first()).toBeVisible();
      expect(new URL(page.url()).hash).toBe(directory ? '#saved-queries' : '');
    }
  );
}
test('log exports use the visible response after changing representation and reloading', async ({ page }) => {
  await openVisualPage(page, 'explore-logs', 'en-US');
  expect(await download(page, 'CSV', 'page')).toContain('Controlled log detail spacing evidence');
  expect(await download(page, 'CSV', 'all-matches')).toContain('Controlled log detail spacing evidence');
  const buttons = page.locator('[data-log-representations]');
  for (const name of ['Table', 'Toplist']) {
    const choice = buttons.getByRole('button', { name, exact: true });
    await choice.press('Enter');
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    const count = page.locator('tbody td[data-log-stat]').first();
    await expect(count).toHaveText('65,415');
    const json: unknown = JSON.parse(await download(page, 'JSON', 'results'));
    expect(json).toMatchObject({ view: 'groups', matchingTotal: 65415, groups: [{ count: 65415 }] });
    expect(JSON.parse(await download(page, 'JSON', 'results-all'))).toEqual(json);
    expect(await download(page, 'CSV', 'results')).toContain('"","all","65415"');
    await page.reload();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await expect(count).toHaveText('65,415');
  }
});

for (const width of [1331, 900, 390]) {
  test('log table keeps export, facets and count aligned during keyboard use at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    await openVisualPage(page, 'explore-table', 'en-US');
    const bar = page.locator(toolbar);
    const filter = bar.locator(facets);
    const download = bar.locator(exportButton);
    const initial = await filter.getAttribute('aria-expanded');
    expect(['true', 'false']).toContain(initial);
    for (const state of [initial, initial === 'true' ? 'false' : 'true', initial]) {
      if (state !== (await filter.getAttribute('aria-expanded'))) {
        await filter.press(state === initial ? 'Space' : 'Enter');
        await expect(filter).toHaveAttribute('aria-expanded', String(state));
        await settleVisualPage(page);
      }
      await bar.scrollIntoViewIfNeeded();
      await expectReachable(filter);
      await expectReachable(download);
      const samples = await measureResults(page, 3);
      expect(samples).toHaveLength(3);
      for (const sample of samples) {
        expect(sample.together).toBe(true);
        expect(sample.first.width).toBeLessThan(sample.available / 2);
        expect(sample.last).not.toBeNull();
        expect(sample.summary).not.toBeNull();
        expect(Math.abs(sample.first.center - sample.last!.center)).toBeLessThanOrEqual(1);
        expect(Math.abs(sample.summary!.center - sample.last!.center)).toBeLessThanOrEqual(1);
        expect(sample.gap).not.toBeNull();
        expect(Math.abs(sample.gap! - tokens.length['space-2'])).toBeLessThanOrEqual(1);
      }
    }
    await filter.press('Tab');
    await expect(download).toBeFocused();
    expect(await focusIssues(download)).toEqual([]);
    await download.press('Enter');
    for (const label of ['Returned results · CSV', 'All matches · CSV']) {
      await expect(page.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
    }
    await page.keyboard.press('Escape');
    for (const label of ['Returned results · CSV', 'All matches · CSV']) {
      await expect(page.getByRole('menuitem', { name: label, exact: true })).toBeHidden();
    }
  });
}

for (const theme of ['default', 'dark'] as const) {
  test(
    'the three signal workspaces share a header edge and keep their results accessible in ' + theme,
    async ({ context }) => {
      const edges: number[] = [];
      for (const id of [
        'explore-metrics',
        'explore-logs',
        'explore-table',
        'explore-traces',
        'explore-spans',
        'explore-groups'
      ]) {
        const page = await context.newPage();
        try {
          await openVisualPage(page, id, 'zh-CN', theme);
          const header = page.locator('[data-explore-page-header]');
          await checkActionSurface(header);
          const bar = await rect(header);
          const title = header.getByRole('heading', { level: 2 });
          edges.push(bar.x);
          expect(Math.abs((await rect(title)).x - bar.x), id).toBeLessThanOrEqual(1);
          expect(Math.abs((await rect(header.locator('[data-signal-view-slot]'))).x - bar.x), id).toBeLessThanOrEqual(
            1
          );
          await checkLegibility(title);
          const geometry = await inspectGeometry(page);
          expect.soft(geometry.issues, id).toEqual([]);
          if (id !== 'explore-metrics') expect(geometry.checks.results, id).toBe(1);
          if (id === 'explore-spans' || id === 'explore-traces') {
            const trigger = page.locator(toolbar).getByRole('button', { name: /CSV/u });
            const [file] = await Promise.all([page.waitForEvent('download'), trigger.click()]);
            const data = await readFile(await file.path(), 'utf8');
            expect(data).toContain('checkout');
          }
        } finally {
          await page.close();
        }
      }
      expect(Math.max(...edges) - Math.min(...edges)).toBeLessThanOrEqual(1);
    }
  );
}

test('metric catalog, actual label centers and advanced options survive a resize', async ({ page }) => {
  await openVisualPage(page, 'explore-metrics', 'en-US');
  const catalog = page.locator('[data-metric-catalog]');
  await expect(catalog.getByRole('button', { name: longName, exact: true })).toBeVisible();
  await expect(catalog.getByRole('button', { name: longMetric, exact: true })).toBeVisible();
  const row = page.locator('[data-metric-query-row="a"]');
  const toggle = row.getByRole('button', { name: 'Query a options' });
  for (const width of [1331, 390, 900, 1331]) {
    await resize(page, width);
    if (width === 390) await catalog.locator('summary').first().click();
    const search = await rect(catalog.getByRole('textbox'));
    const inventory = await rect(catalog.getByRole('button', { name: 'View metric inventory' }));
    expect(Math.abs(search.height - inventory.height)).toBeLessThanOrEqual(1);
    expect(search.width).toBeGreaterThanOrEqual(144);
    if (inventory.y >= search.bottom) {
      expect(Math.abs(inventory.x - search.x)).toBeLessThanOrEqual(1);
      expect(inventory.y - search.bottom).toBeGreaterThanOrEqual(7);
    }
    if (width === 390) await catalog.locator('summary').first().click();
    const before = await rect(row);
    const metric = await rect(row.locator('[data-metric-plan-ref]'));
    const badge = await rect(row.locator('button').first());
    expect(Math.abs(metric.center - badge.center)).toBeLessThanOrEqual(1);
    const label = row
      .locator('label')
      .filter({ has: page.getByRole('combobox') })
      .last();
    const caption = await rect(label.locator(':scope > span').first());
    const field = await rect(label.locator('.ant-select').first());
    expect(Math.abs(caption.center - field.center)).toBeLessThanOrEqual(1);
    await toggle.press('Enter');
    const panel = page.locator('[id="' + String(await toggle.getAttribute('aria-controls')) + '"]');
    await expect(panel).toBeVisible();
    await settleVisualPage(page);
    expect((await rect(panel)).y).toBeGreaterThanOrEqual((await rect(toggle)).bottom);
    expect((await rect(panel)).right).toBeLessThanOrEqual(before.right + 1);
    await toggle.press('Space');
    await expect(panel).toBeHidden();
    await settleVisualPage(page);
    const after = await rect(row);
    expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
  }
});

for (const locale of ['zh-CN', 'en-US']) {
  test('trace filters keep labels and painted controls aligned across widths in ' + locale, async ({ page }) => {
    await openVisualPage(page, 'explore-spans', locale);
    const fields = page.locator('[data-trace-filter-rail] [data-explore-essential-filters]');
    const status = fields.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: /HTTP/u }) });
    const duration = fields.locator('input[inputmode=numeric]').first();
    for (const width of [390, 700, 701, 1331]) {
      await resize(page, width);
      const height = tokens.length[width <= 700 ? 'control-height-touch' : 'control-height-regular'];
      const field = await rect(duration);
      const host = await rect(status);
      const surface = await rect(status.locator('.ant-select-selector'));
      const statusLabel = await rect(
        fields
          .locator(':scope > div')
          .filter({ has: page.getByRole('combobox', { name: /HTTP/u }) })
          .locator(':scope > span')
      );
      const minimumLabel = await rect(
        fields
          .locator(':scope > div')
          .filter({ has: page.locator('input[inputmode=numeric]') })
          .first()
          .locator(':scope > span')
      );
      const label = locale + ' ' + String(width);
      const header = page.locator('[data-explore-page-header]');
      const tools = await rect(header.locator('[data-signal-header-level=tools]'));
      const panel = await rect(page.locator('#explore-panel-traces'));
      expect.soft(panel.y - tools.bottom, label).toBeGreaterThanOrEqual(tokens.length['space-2'] - 1);
      expect.soft(await header.evaluate(el => el.scrollHeight - el.clientHeight), label).toBeLessThanOrEqual(1);
      expect.soft([host.height, surface.height, field.height], label).toEqual([height, height, height]);
      expect.soft(Math.abs(host.center - surface.center), label).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(surface.center - field.center), label).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(statusLabel.bottom - minimumLabel.bottom), label).toBeLessThanOrEqual(1);
      expect.soft((await inspectGeometry(page)).issues, label).toEqual([]);
    }
  });
}

test('metric unit and action popovers stay reachable with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1331, height: 901 });
  await openMetric(page, false, 'ms');
  const settings = page.getByRole('button', { name: 'Display settings', exact: true });
  const unit = page.getByRole('combobox', { name: 'Graph unit' });
  const popover = page.locator('.ant-popover').filter({ has: unit });
  for (const width of [1331, 390]) {
    await resize(page, width);
    await settings.click();
    await settleVisualPage(page);
    await expectReachable(popover);
    await unit.focus();
    await unit.press('ArrowDown');
    const seconds = page.getByRole('option', { name: 's', exact: true });
    await settleVisualPage(page);
    await expectReachable(seconds);
    await seconds.click();
    await expect.poll(() => new URL(page.url()).searchParams.get('metricView')).toContain('"displayUnit":"s"');
    await settings.click();
    const actions = page.getByRole('button', { name: 'Chart actions', exact: true });
    const trigger = await rect(actions);
    expect(Math.abs(trigger.width - trigger.height)).toBeLessThanOrEqual(1);
    expect(trigger.width).toBeGreaterThanOrEqual(32);
    await expectReachable(actions);
    await actions.press('Enter');
    const create = page.getByRole('button', { name: 'Create alert rule', exact: true });
    await settleVisualPage(page);
    await expectReachable(create);
    await expect(create).toBeFocused();
    await create.press('Escape');
    await expect(actions).toBeFocused();
  }
});

for (const locale of ['en-US', 'zh-CN']) {
  test('log search keeps Ask, Add and Query together in ' + locale, async ({ page }) => {
    const missing = await openVisualPage(page, 'explore-logs', locale);
    const row = page.locator('[data-log-command-fields]');
    const ask = row.locator('button[data-log-command-skip-submit][aria-haspopup="dialog"]');
    const add = row
      .locator('[data-log-add-actions]')
      .getByRole('button', { name: locale === 'en-US' ? 'Add' : '添加', exact: true });
    const query = row.locator('button[type=submit]');
    const input = row.locator('[data-log-search-input]');
    for (const width of [1331, 900, 390]) {
      await resize(page, width);
      for (const text of ['', 'service:"checkout"']) {
        await input.press('ControlOrMeta+a');
        if (text) await input.pressSequentially(text);
        else await input.press('Backspace');
        if (text) await expect(input).toContainText(text);
        else await expect(input).not.toContainText('checkout');
        await settleVisualPage(page);
        const controls = await Promise.all([ask, add, query].map(rect));
        for (const control of controls) {
          expect(Math.abs(control.height - controls[0].height), 'control height at ' + width).toBeLessThanOrEqual(1);
          expect(Math.abs(control.center - controls[0].center), 'control center at ' + width).toBeLessThanOrEqual(1);
        }
        const search = await rect(input);
        if (width > 700) expect(Math.abs(search.center - controls[0].center)).toBeLessThanOrEqual(1);
        else expect(controls[0].y - search.bottom).toBeGreaterThanOrEqual(tokens.length['space-2'] - 1);
        expect(controls[2].x - controls[1].right).toBeGreaterThanOrEqual(tokens.length['space-2'] - 1);
        expect(await row.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
    }
    await ask.press('Enter');
    await expect(page.getByRole('dialog').last()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(ask).toBeFocused();
    expect([...missing]).toEqual([]);
  });
}
