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
import { rect, resize } from './visual-interactions';

type Measure = { function: string; field: string };
const measures: Measure[] = [
  { function: 'avg', field: 'attribute:amount' },
  { function: 'sum', field: 'attribute:amount' }
];
const analysis = {
  version: 1,
  representation: 'table',
  limit: 20,
  order: 'count-desc',
  minCount: 1,
  additionalMeasures: measures
};
for (const [locale, width] of [
  ['en-US', 1331],
  ['zh-CN', 390]
] as const) {
  test('edits saved log measures without silently dropping ranked columns at ' + width + 'px', async ({ page }) => {
    const zh = locale === 'zh-CN';
    await prepareVisualPage(page, 'explore-logs', locale);
    await page.setViewportSize({ width, height: 901 });
    const history: Measure[][] = [];
    await page.route('**/api/logs/analysis?*', route => {
      const params = new URL(route.request().url()).searchParams;
      const extra = JSON.parse(params.get('additionalMeasures') ?? '[]') as Measure[];
      history.push(extra);
      const data = {
        window: { start: Number(params.get('start')), end: Number(params.get('end')) },
        field: null,
        view: 'groups',
        limit: 20,
        order: 'count-desc',
        minCount: 1,
        matchingTotal: 3,
        truncated: false,
        intervalMs: null,
        additionalMeasures: extra,
        groups: [
          {
            kind: 'all',
            value: null,
            count: 3,
            buckets: [],
            additionalMeasurements: extra.map(m => ({
              state: 'ready',
              sampleCount: 3,
              value: m.function === 'avg' ? 11 : 33
            }))
          }
        ]
      };
      return route.fulfill({ json: { code: 0, data } });
    });
    const params = new URLSearchParams({
      signal: 'logs',
      timeRange: 'last-30m',
      searchSyntax: 'structured-v1',
      logAnalysis: JSON.stringify(analysis)
    });
    await page.goto('/explore?' + params.toString());
    await expect.poll(() => history.at(-1)).toEqual(measures);
    const ranking = page.getByRole('button', { name: zh ? '排行榜' : 'Toplist', exact: true });
    await ranking.click();
    await expect(ranking).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: zh ? '日志分析' : 'Log analysis', exact: true }).click();
    const form = page.getByRole('dialog');
    const add = form.getByRole('button', { name: zh ? '添加度量' : 'Add measure' });
    const remove = form.getByRole('button', { name: zh ? '移除度量 1' : 'Remove measure 1' });
    await expect(remove).toBeVisible();
    await settleVisualPage(page);
    await resize(page, width);
    const row = remove.locator('..');
    const [operation, field, action] = await Promise.all([
      rect(row.locator('.ant-select').first()),
      rect(row.locator('.ant-select').last()),
      rect(remove)
    ]);
    expect(Math.abs(operation.center - field.center)).toBeLessThanOrEqual(1);
    expect(Math.abs(action.center - field.center)).toBeLessThanOrEqual(1);
    expect(Math.abs(action.height - field.height)).toBeLessThanOrEqual(1);
    expect(action.x - field.right).toBeGreaterThanOrEqual(7.5);
    expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await remove.focus();
    await page.keyboard.press('Enter');
    await expect(add).toBeFocused();
    await form.getByRole('button', { name: zh ? /^确\s*认$/ : 'Confirm' }).click();
    await expect.poll(() => history.at(-1)).toEqual(measures.slice(1));
    await expect(ranking).toHaveAttribute('aria-pressed', 'true');
    const current = new URL(page.url()).searchParams.get('logAnalysis');
    expect(JSON.parse(current!)).toMatchObject({ representation: 'toplist', additionalMeasures: measures.slice(1) });
    await page.reload();
    await expect(ranking).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => history.length).toBeGreaterThanOrEqual(3);
    expect(history.at(-1)).toEqual(measures.slice(1));
  });
}
