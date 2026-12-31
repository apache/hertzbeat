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
import { prepareVisualPage, settleVisualPage } from './visual-page';

const dimensions = [
  { field: 'attribute:team', limit: 2 },
  { field: 'attribute:phase', limit: 1 }
];
const grouping = { version: 1, dimensions };
const additionalMeasures = [{ function: 'avg', field: 'attribute:amount' }];
const analysis = {
  version: 1,
  representation: 'pie',
  order: 'count-desc',
  limit: 2,
  minCount: 1,
  grouping,
  additionalMeasures
};

function group(names: string[], count: number) {
  return {
    keys: names.map((value, i) => ({ field: dimensions[i].field, kind: 'value', value })),
    kind: null,
    value: null,
    count,
    buckets: [],
    additionalMeasurements: [{ state: 'ready', sampleCount: count, value: count * 3 }]
  };
}

function result(params: URLSearchParams) {
  return {
    window: { start: Number(params.get('start')), end: Number(params.get('end')) },
    field: null,
    view: 'hierarchy',
    grouping,
    limit: 2,
    order: 'count-desc',
    minCount: 1,
    matchingTotal: 12,
    truncated: true,
    intervalMs: null,
    additionalMeasures,
    groups: [group(['red'], 9), group(['blue'], 3), group(['red', 'begin'], 3), group(['blue', 'begin'], 1)]
  };
}

for (const [locale, width] of [
  ['en-US', 1331],
  ['zh-CN', 390]
] as const) {
  test('counts only disjoint leaves and keeps the frequency table usable at ' + width + 'px', async ({ page }) => {
    const zh = locale === 'zh-CN';
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await prepareVisualPage(page, 'explore-logs', locale);
    await page.setViewportSize({ width, height: 901 });
    const requests: URLSearchParams[] = [];
    await page.route('**/api/logs/analysis?*', route => {
      const params = new URL(route.request().url()).searchParams;
      requests.push(params);
      return route.fulfill({ json: { code: 0, data: result(params) } });
    });
    await page.goto(
      '/explore?' +
        new URLSearchParams({
          signal: 'logs',
          timeRange: 'last-30m',
          searchSyntax: 'structured-v1',
          logAnalysis: JSON.stringify(analysis)
        }).toString()
    );
    const panel = page.locator('[data-explore-logs-region="result"]');
    const chart = (name: string) => panel.getByRole('img', { name, exact: true }).locator('svg');
    const rows = panel.locator('tbody tr');
    const other = zh ? '其他或未显示' : 'Other / unshown';
    await expect(chart(zh ? '饼图' : 'Pie chart')).toBeVisible();
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText('25%');
    await expect(rows.last()).toContainText(other);
    await expect(rows.last()).toContainText('66.67%');
    await expect(rows.last().getByRole('button')).toHaveCount(0);
    const tree = zh ? '矩形树图' : 'Treemap';
    await page.getByRole('button', { name: tree, exact: true }).click();
    await expect(chart(tree)).toBeVisible();
    await expect(rows).toHaveCount(6);
    await expect(rows.first()).toContainText('75%');
    await expect(rows.nth(2)).toContainText(other);
    await expect(rows.nth(2)).toContainText('50%');
    const toggle = rows.first().getByRole('button', { name: '"red"', exact: true });
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(rows).toHaveCount(4);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Enter');
    await expect(rows).toHaveCount(6);
    await settleVisualPage(page);
    const label = rows.first().getByRole('button', { name: /red/ }).last();
    const lines = await label.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el.querySelector('span') ?? el);
      return new Set(Array.from(range.getClientRects(), r => Math.round(r.top))).size;
    });
    expect(lines).toBe(1);
    const tableRegion = panel.getByRole('region', { name: zh ? '表格' : 'Table', exact: true });
    const clippedShare = await tableRegion.evaluate(container => {
      const share = container.querySelector('tbody tr td:nth-child(3)')!;
      return share.getBoundingClientRect().right - container.getBoundingClientRect().right;
    });
    expect(clippedShare).toBeLessThanOrEqual(1);
    if (width === 390) {
      await tableRegion.focus();
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => tableRegion.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: zh ? '表格' : 'Table', exact: true }).click();
    await expect(chart(tree)).toHaveCount(0);
    await expect(rows).toHaveCount(6);
    expect(requests.length).toBeGreaterThan(0);
    for (const params of requests) {
      expect(params.get('view')).toBe('hierarchy');
      expect(JSON.parse(params.get('grouping')!)).toEqual(grouping);
      expect(JSON.parse(params.get('additionalMeasures')!)).toEqual(additionalMeasures);
    }
    expect(errors).toEqual([]);
  });
}
