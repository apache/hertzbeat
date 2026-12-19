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

import { expect, test, type Page } from '@playwright/test';
import { inspectGeometry } from './visual-geometry';
import { contrastRatio } from './visual-styles';

const base = `<style>
  * {box-sizing:border-box}
  [data-hb-operational-page] {display:grid; gap:16px}
  [data-hb-operational-command-bar], [data-hb-operational-page-actions], [data-signal-result-toolbar] {
    display:flex; align-items:center; gap:8px; flex-wrap:wrap;
  }
  input,button,.ant-select {font:13px/20px sans-serif; height:32px; width:100px; border-radius:5px}
  .ant-btn-sm {height:28px; font:12px/18px sans-serif; border-radius:4px}
  .ant-switch {height:20px; width:40px; border-radius:10px}
  .ant-btn-icon-only {width:32px}
</style>`;

async function rules(page: Page) {
  return (await inspectGeometry(page)).issues.map(issue => issue.rule);
}

test('the same sRGB help text can pass on white and become illegible on a tinted background', () => {
  const ink = 'rgb(105, 113, 128)';
  expect(contrastRatio(ink, 'color(srgb 1 1 1)')).toBeCloseTo(4.91, 2);
  expect(contrastRatio('color(srgb 0.411765 0.443137 0.501961)', 'rgb(241, 242, 245)')).toBeLessThan(4.5);
  expect(() => contrastRatio(ink, 'rgba(0, 0, 0, 0.5)')).toThrow('opaque');
});

test('equal but oversized controls and uniformly enlarged text violate the theme scale', async ({ page }) => {
  await page.setContent(
    base +
      `<div data-hb-operational-command-bar>
    <input class="ant-input" placeholder="Filter">
    <div class="ant-select ant-select-single" style="display:flex;align-items:center">Type</div>
    <button class="ant-btn">Query</button>
    <button class="ant-switch" role="switch" aria-label="Live"></button>
  </div>`
  );
  expect(await rules(page)).toEqual([]);
  await page.addStyleTag({ content: 'input,button.ant-btn,.ant-select {height:40px;font:16px/24px sans-serif}' });
  const broken = await inspectGeometry(page);
  expect(broken.issues.filter(x => x.rule === 'control-height').map(x => x.deltaPx)).toEqual([8, 8, 8]);
  expect(broken.issues.map(x => x.rule)).toEqual(expect.arrayContaining(['control-font-size', 'control-line-height']));
  await page.addStyleTag({ content: 'input {height:18px} .ant-select {height:54px}' });
  expect((await inspectGeometry(page)).issues.filter(x => x.rule === 'control-height').map(x => x.deltaPx)).toEqual([
    -14, 22, 8
  ]);
});

test('the touch breakpoint and compact actions use separate dimensions', async ({ page }) => {
  await page.setContent(
    base +
      `<div data-hb-operational-page-actions>
    <button class="ant-btn ant-btn-sm">Edit</button>
  </div><div data-hb-operational-command-bar>
    <button class="ant-btn ant-btn-icon-only" aria-label="Refresh"></button>
  </div>`
  );
  await page.setViewportSize({ width: 701, height: 700 });
  expect(await rules(page)).toEqual([]);
  await page.setViewportSize({ width: 700, height: 700 });
  expect(await rules(page)).toEqual(expect.arrayContaining(['control-height', 'icon-button-width']));
  await page.addStyleTag({ content: 'button.ant-btn {height:36px} .ant-btn-icon-only {width:36px}' });
  expect(await rules(page)).toEqual([]);
});

test('toolbar spacing is measured on both axes with one-pixel tolerance, without charging flexible space', async ({
  page
}) => {
  await page.setContent(
    base +
      `<div data-hb-operational-page-actions>
    <button class="ant-btn">Views</button><button class="ant-btn">Report</button><button class="ant-btn">Archive</button>
  </div>`
  );
  const gap = async (size: number) => {
    await page.addStyleTag({
      content: '[data-hb-operational-page-actions]{width:calc(200px + ' + size + 'px); gap:' + size + 'px}'
    });
    return rules(page);
  };
  for (const size of [7, 8, 9]) expect(await gap(size)).toEqual([]);
  for (const size of [4, 24]) expect(await gap(size)).toEqual(expect.arrayContaining(['column-gap', 'row-gap']));
  await page.addStyleTag({
    content: '[data-hb-operational-page-actions] {width:600px;justify-content:space-between;gap:8px}'
  });
  expect(await rules(page)).toEqual([]);
});

test('results distinguish the page section gap from the signal gap even when both grow', async ({ page }) => {
  await page.setContent(
    base +
      `<div data-hb-operational-page data-mode="data">
    <div data-hb-operational-command-bar><button class="ant-btn">Search</button></div>
    <div data-hb-operational-result-region>Content</div>
  </div>
  <div data-explore-logs-region="result">
    <div data-signal-result-toolbar style="padding-bottom:8px">
      <button class="ant-btn"><span data-facet-toggle-label>Filters</span></button>
      <button class="ant-btn"><span data-result-export-label>Export</span></button>
    </div><div>Data</div>
  </div>`
  );
  expect(await rules(page)).toEqual([]);
  await page.addStyleTag({
    content: '[data-hb-operational-page] {row-gap:24px} [data-signal-result-toolbar]+div{padding:1px; margin-top:8px}'
  });
  expect((await inspectGeometry(page)).issues.filter(x => x.rule === 'result-gap').map(x => x.deltaPx)).toEqual([8, 8]);
});

test('one primary action and consistent button corners per action area, with joined edges preserved', async ({
  page
}) => {
  await page.setContent(
    base +
      `<div data-hb-operational-page-actions>
    <button class="ant-btn ant-btn-primary">Create</button>
    <button class="ant-btn" id="export">Export</button>
    <div class="ant-space-compact" style="display:flex">
      <button class="ant-btn ant-btn-compact-item" style="border-radius:5px 0 0 5px">A</button>
      <button class="ant-btn ant-btn-compact-item" style="border-radius:0 5px 5px 0">B</button>
    </div>
  </div>`
  );
  expect(await rules(page)).toEqual([]);
  await page.locator('#export').evaluate(el => {
    el.classList.add('ant-btn-primary');
    el.style.borderRadius = '18px';
  });
  expect(await rules(page)).toEqual(expect.arrayContaining(['control-radius', 'multiple-primary']));
});

test('a segmented row and a field label occupy space even when the button above ends sooner', async ({ page }) => {
  await page.setContent(
    base +
      `<div data-hb-operational-command-bar style="display:grid; width:200px">
    <div><button class="ant-btn">Views</button></div>
    <div class="ant-segmented" style="height:32px">List</div>
    <div style="display:grid;gap:4px"><label for="query">Query</label><input class="ant-input" id="query"></div>
  </div>`
  );
  expect(await rules(page)).toEqual([]);
  await page.addStyleTag({ content: '.ant-segmented {margin-bottom:8px}' });
  expect((await inspectGeometry(page)).issues).toContainEqual(expect.objectContaining({ rule: 'row-gap', deltaPx: 8 }));
});

test('declared compact toolbars keep body text and expand together for touch', async ({ page }) => {
  await page.setContent(
    base +
      `<style>
    [data-hb-action-toolbar] {display:flex; gap:8px; align-items:center}
    [data-hb-action-toolbar] > * {height:28px}
    .ant-btn-icon-only {width:28px}
    @media (max-width:700px) {
      [data-hb-action-toolbar] > * {height:36px}
      .ant-btn-icon-only {width:36px}
    }
  </style>
  <header data-hb-action-toolbar="compact">
    <h3>Board</h3><input class="ant-input" style="margin-inline-start:auto" placeholder="Service">
    <button class="ant-btn" data-hb-action="toolbar">Edit</button>
    <button class="ant-btn ant-btn-icon-only" data-hb-action="toolbar" aria-label="Refresh"></button>
  </header>`
  );
  expect(await rules(page)).toEqual([]);
  await page.setViewportSize({ width: 580, height: 750 });
  expect(await rules(page)).toEqual([]);
  await page.addStyleTag({ content: 'input.ant-input {height:28px}' });
  expect(await rules(page)).toContain('control-height');
});

test('ordinary forms, sign-in and lock panels and display-contents groups retain their scales', async ({ page }) => {
  await page.setContent(
    base +
      `<div data-passport-page><div class="ant-form-item"><input class="ant-input" style="height:42px"></div></div>
  <section aria-labelledby="session-lock-title"><h2 id="session-lock-title">Locked</h2><div class="ant-form-item"><input class="ant-input" style="height:42px"></div></section>
  <div class="ant-form-item"><input class="ant-input" id="field"></div>
  <div data-hb-operational-command-bar><div style="display:contents"><button class="ant-btn">A</button><button class="ant-btn">B</button></div></div>`
  );
  expect(await rules(page)).toEqual([]);
  await page.addStyleTag({ content: '#field {height:40px} [data-hb-operational-command-bar]{gap:18px}' });
  expect(await rules(page)).toEqual(expect.arrayContaining(['control-height', 'column-gap']));
  await page.setViewportSize({ width: 959, height: 750 });
  const { issues } = await inspectGeometry(page);
  expect(issues.filter(x => x.rule === 'control-height' && x.deltaPx === 10)).toHaveLength(2);
  await page.locator('input.ant-input[style]').evaluateAll(fields => fields.forEach(el => el.removeAttribute('style')));
  expect((await inspectGeometry(page)).issues.filter(x => x.rule === 'control-height').map(x => x.deltaPx)).toEqual([
    8
  ]);
});
