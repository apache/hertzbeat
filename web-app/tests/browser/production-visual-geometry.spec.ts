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

import { expect, test } from '@playwright/test';
import { focusIssues } from './visual-focus';
import { inspectGeometry } from './visual-geometry';

test('geometry checker distinguishes alternative densities from drift in one row', async ({ page }) => {
  await page.setContent(`<style>
    button{appearance:none;padding:0;border:1px solid;box-sizing:border-box;height:32px;display:inline-flex;align-items:center;justify-content:center}
    [role="toolbar"]{display:flex;gap:8px;align-items:center}
    button[role="switch"]{height:22px}
    svg{width:14px;height:14px}
    .compact button{height:26px}
  </style>
  <div role="toolbar"><button>搜索</button><button>Export</button>
    <button role="switch" aria-label="Trace only"></button>
    <button aria-label="Apply" class="ant-btn ant-btn-icon-only"><svg viewBox="0 0 16 16"><rect width="16" height="16"/></svg></button>
  </div><div role="toolbar" class="compact"><button>One</button><button>Two</button></div>`);
  const check = () => inspectGeometry(page);
  const clean = await check();
  expect(clean.checks.rows).toBeGreaterThanOrEqual(3);
  expect(clean.checks.icons).toBe(1);
  expect(clean.issues).toEqual([]);
  await page.addStyleTag({ content: 'button:first-child {height:28px} svg {transform:translateY(3px)}' });
  const broken = await check();
  expect(broken.issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rule: 'row-height', target: '搜索 / Export', deltaPx: 4 }),
      expect.objectContaining({ rule: 'button-icon-center', target: 'Apply', deltaPx: 3 })
    ])
  );
});

test('geometry checker reports detached controls even when a result view omitted its toolbar', async ({ page }) => {
  await page.setContent(`<div data-explore-logs-region="result" style="display:flex;flex-direction:column">
    <button style="height:32px"><span data-facet-toggle-label>Hide filters</span></button>
    <div style="height:36px">Results</div>
    <div><button style="height:32px"><span data-result-export-label>Export</span></button></div>
    <table><tr><td>One group</td></tr></table>
  </div>`);
  const { issues } = await inspectGeometry(page);
  expect(issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rule: 'detached-export', deltaPx: 68 }),
      expect.objectContaining({ rule: 'stretched-filter' })
    ])
  );
});

test('checks ink inside the SVG, clipped controls and the space between rows', async ({ page }) => {
  await page.setContent(`<style>
    [role=toolbar] { display:flex; flex-wrap:wrap; width:80px; row-gap:8px }
    .clip { width:80px; overflow:hidden }
    button{flex:none; width:80px;height:32px;display:flex;align-items:center;justify-content:center}
    svg{width:20px;height:20px}
    .scroll { width:40px; overflow-x:auto }
  </style>
  <div class="clip"><div role="toolbar">
    <button aria-label="Actions" class="ant-btn ant-btn-icon-only"><svg viewBox="0 0 20 20"><rect x="6" y="6" width="8" height="8"/></svg></button>
    <button>Apply</button>
  </div></div><div class="scroll"><button class="ant-btn">Table</button></div>`);
  const check = () => inspectGeometry(page);
  expect((await check()).issues).toEqual([]);
  await page.addStyleTag({
    content: '.clip {width:70px} [role=toolbar]{row-gap:0} svg rect {transform:translateY(3px)}'
  });
  const broken = await check();
  expect(broken.issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rule: 'icon-ink-center', deltaPx: 3 }),
      expect.objectContaining({ rule: 'control-clipped', deltaPx: 10 }),
      expect.objectContaining({ rule: 'row-gap', deltaPx: -8 })
    ])
  );
  expect(broken.issues.some(issue => issue.target === 'Table')).toBe(false);
});

test('A07 search inputs and actions retain their height after wrapping', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setContent(`<style>
    [role=search]{display:grid;gap:8px;width:180px}
    input,button{box-sizing:border-box;height:36px;font:13px/20px sans-serif;border-radius:5px}
  </style>
  <div data-hb-operational-command-bar role="search">
    <input class="ant-input" placeholder="Search">
    <button class="ant-btn">Apply</button>
    <button class="ant-switch" role="switch" style="height:20px">Live</button>
  </div>`);
  expect((await inspectGeometry(page)).issues).toEqual([]);
  await page.addStyleTag({ content: 'input{height:32px}' });
  expect((await inspectGeometry(page)).issues).toContainEqual(
    expect.objectContaining({ rule: 'row-height', target: 'Search / Apply', deltaPx: 4 })
  );
});

for (const notice of ['', '<div role="alert">Retry the last query</div>']) {
  test(
    'checks the Span gap while the count is absent ' + (notice ? 'with a notice' : 'without a notice'),
    async ({ page }) => {
      await page.setContent(`<div id="explore-panel-traces">
      <div data-signal-result-toolbar style="display:flex;gap:8px">
        <button style="height:32px"><span data-facet-toggle-label>Filters</span></button>
        <button style="height:32px">Columns</button>
      </div>
      <div data-trace-results>${notice}<table data-span-table style="border-spacing:0">
        <thead><tr><th>Start</th></tr></thead>
      </table></div>
    </div>`);
      const broken = await inspectGeometry(page);
      expect(broken.checks.results).toBe(1);
      expect(broken.issues).toContainEqual(expect.objectContaining({ rule: 'result-gap', deltaPx: -8 }));
      await page.addStyleTag({ content: '[data-signal-result-toolbar]{padding-bottom:8px}' });
      const repaired = await inspectGeometry(page);
      expect(repaired.checks.results).toBe(1);
      expect(repaired.issues).toEqual([]);
    }
  );
}

test('detects flush Span tables and adjacent operational results', async ({ page }) => {
  await page.setContent(`<div id="explore-panel-traces">
    <div data-signal-result-toolbar style="display:flex;align-items:center;gap:8px">
      <span data-signal-result-summary>1 / 2 · 80</span>
      <button style="height:32px"><span data-result-export-label>Export</span></button>
    </div>
    <div data-trace-results><table data-span-table style="border-spacing:0"><thead><tr><th>Start</th></tr></thead></table></div>
  </div>`);
  const check = () => inspectGeometry(page);
  expect((await check()).issues).toContainEqual(expect.objectContaining({ rule: 'result-gap', deltaPx: -8 }));
  await page.addStyleTag({ content: '[data-signal-result-toolbar]{padding-bottom:8px}' });
  const repaired = await check();
  expect(repaired.checks.results).toBe(1);
  expect(repaired.issues).toEqual([]);

  await page.setContent(`<div data-hb-operational-command-bar><button>Refresh</button></div>
    <div hidden>Hidden filter</div>
    <div data-hb-operational-result-region style="position:absolute;right:0">Overlay</div>
    <div data-hb-operational-result-region>Results</div>`);
  expect((await check()).issues).toContainEqual(expect.objectContaining({ rule: 'result-gap', deltaPx: -8 }));
  await page.addStyleTag({ content: '[data-hb-operational-command-bar]{padding-bottom:8px}' });
  expect((await check()).issues).toEqual([]);
  await page.addStyleTag({ content: 'body{display:flex} [data-hb-operational-command-bar]{padding-bottom:0}' });
  expect((await check()).issues).toEqual([]);
});

test('uses the accessibility tree for icon actions, including names on descendants', async ({ page }) => {
  await page.setContent(`<style>button,a{display:inline-flex;width:32px;height:32px;align-items:center;justify-content:center}svg{height:16px;width:16px}</style>
    <button aria-label="刷新"><svg aria-hidden="true"></svg></button>
    <button><span role="img" aria-label="Previous"><svg></svg></span></button>
    <button><svg aria-hidden="true"></svg></button>
    <a href="/reports"><svg aria-hidden="true"></svg></a>
    <button class="ant-btn" aria-label="Loading"><span class="anticon-spin" style="display:flex">
      <svg viewBox="0 0 16 16"><rect width="16" height="6"/></svg></span></button>`);
  const { issues } = await inspectGeometry(page);
  expect(issues.map(({ rule, target }) => [rule, target])).toEqual([
    ['unnamed-icon', 'button'],
    ['unnamed-icon', 'a']
  ]);
});

test('checks typography within comparable button rows, including cropped text', async ({ page }) => {
  await page.setContent(
    '<style>button{height:32px;font:13px/20px sans-serif;display:flex;align-items:center;justify-content:center;border:none}[role=toolbar]{display:flex;gap:8px}</style><div role="toolbar"><button class="ant-btn">Query</button><button class="ant-btn">Export</button></div>'
  );
  expect((await inspectGeometry(page)).issues).toEqual([]);
  await page.addStyleTag({ content: 'button+button{font-size:16px;line-height:24px;width:20px;overflow:hidden}' });
  const { issues } = await inspectGeometry(page);
  expect(issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rule: 'row-font-size', deltaPx: 3 }),
      expect.objectContaining({ rule: 'row-line-height', deltaPx: 4 }),
      expect.objectContaining({ rule: 'button-overflow' })
    ])
  );
});

test('a focus outline needs room inside clipped ancestors and an unobstructed target', async ({ page }) => {
  await page.setContent(
    '<style>div{overflow:hidden;padding:4px}button{outline:2px solid blue;outline-offset:2px;height:32px}</style><div><button>Inspect</button></div>'
  );
  const action = page.getByRole('button');
  await page.keyboard.press('Tab');
  expect(await focusIssues(action)).toEqual([]);
  await page.addStyleTag({ content: 'div{padding:0}body::after{content:"";position:fixed;inset:0;background:white}' });
  expect(await focusIssues(action)).toEqual(expect.arrayContaining(['focus-clipped', 'focus-covered']));
  await page.addStyleTag({ content: 'button:focus-visible{outline:none}' });
  expect(await focusIssues(action)).toContain('focus-invisible');
  await page.addStyleTag({
    content: 'body::after{display:none}button:focus-visible{border-color:blue;box-shadow:inset 0 0 0 2px blue}'
  });
  expect(await focusIssues(action)).toEqual([]);
  await page.addStyleTag({ content: 'button:focus-visible{box-shadow:inset 0 0 0 1px blue}' });
  expect(await focusIssues(action)).toContain('focus-invisible');
});

test('A05 A06 hit testing catches a transparent cover and a vertical crop but allows a scroller', async ({ page }) => {
  await page.setContent(
    '<style>button{width:76px;height:32px}section{position:relative;overflow:hidden;width:120px}aside{overflow:auto;height:20px}</style><section><button class="ant-btn">Open</button></section><aside><button class="ant-btn">Scroll</button></aside>'
  );
  expect((await inspectGeometry(page)).issues).toEqual([]);
  await page.addStyleTag({
    content:
      'section{height:26px}section::after{content:"";position:fixed;opacity:0;inset:8px auto auto 8px;width:70px;height:26px}'
  });
  const { issues } = await inspectGeometry(page);
  expect(issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rule: 'covered-target', target: 'Open' }),
      expect.objectContaining({ rule: 'control-clipped', target: 'Open', deltaPx: 6 })
    ])
  );
  expect(issues.some(issue => issue.target === 'Scroll')).toBe(false);
});

test('B02 B03 B05 glyphs, label clipping and a switch are checked independently of line boxes', async ({ page }) => {
  await page.setContent(`<style>
   button, label, .row{display:flex;align-items:center;gap:8px;font:14px/20px sans-serif}
   .ant-btn{height:32px;padding:0 8px}button[role=switch]{height:18px;width:32px}
   .clip{height:22px;overflow:hidden}
  </style>
  <button class="ant-btn"><span>Metric 查询</span></button>
  <div class="row"><label for="live"><span>Live</span></label><button id="live" role="switch" aria-checked="true"></button></div>
  <div class="clip"><label>Grouped 数据</label></div>`);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const clean = await inspectGeometry(page);
  expect(clean.issues).toEqual([]);
  expect(clean.checks.labels).toBeGreaterThan(0);
  expect(clean.checks.glyphs).toBeGreaterThan(0);
  await page.addStyleTag({
    content: '.ant-btn span{position:relative;top:5px}.row label{position:relative;top:6px}.clip{height:10px}'
  });
  const broken = await inspectGeometry(page);
  expect(broken.issues.map(issue => issue.rule)).toEqual(
    expect.arrayContaining(['glyph-center', 'glyph-clipped', 'label-center'])
  );
});

test('A05 B06 collapsed fields are skipped but a visible summary and partial clamp are measured', async ({ page }) => {
  await page.setContent(`<style>
  button{font:13px/20px sans-serif;padding:0;border:0;width:73px}
  .wrap{display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2}
  summary button,details div button{width:18px; overflow:hidden; white-space:nowrap}
  </style>
  <details><summary><button class="ant-btn">Summary</button></summary>
  <div><button class="ant-btn">Hidden</button></div></details>
  <button title="checkout0 payment completed" class="ant-btn wrap"><span>checkout0 payment completed</span></button>`);
  const overflow = async () =>
    (await inspectGeometry(page)).issues.filter(issue => issue.rule === 'button-overflow').map(issue => issue.target);
  expect(await overflow()).toEqual(['Summary']);
  await page.locator('details').evaluate(el => el.setAttribute('open', ''));
  await page.addStyleTag({ content: '.wrap{height:34px}' });
  expect(await overflow()).toEqual(['Summary', 'Hidden', 'checkout0 payment completed']);
});

test('A05 a sticky footer can reveal a field by scrolling but cannot excuse another obstruction', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.setContent(`
    <style>
      body { margin: 0 }
      main { padding-top: 550px; padding-bottom: 500px }
      section { position: relative }
      footer { position: sticky; bottom: 0; height: 60px; background: white }
      button { height: 32px }
    </style>
    <main><section><button>Edit</button></section></main>
    <footer><button>Save</button></footer>`);
  await page.evaluate(() => scrollTo(0, 5));
  const clean = await inspectGeometry(page);
  expect(clean.checks.hits).toBe(2);
  expect(clean.issues).toEqual([]);
  expect(await page.evaluate(() => scrollY)).toBe(5);
  await page.addStyleTag({ content: 'section::after{content:"";position:absolute;inset:0}' });
  expect((await inspectGeometry(page)).issues).toEqual([
    expect.objectContaining({ rule: 'covered-target', target: 'Edit' })
  ]);
  expect(await page.evaluate(() => scrollY)).toBe(5);
});

test('A05 a modal blocks the background while its own targets must still be reachable', async ({ page }) => {
  await page.setContent(
    '<button>Behind</button><section role="dialog" aria-modal="true" style="position:fixed;inset:0;background:white"><button style="height:32px">Save</button></section>'
  );
  const clean = await inspectGeometry(page);
  expect(clean.checks.hits).toBe(1);
  expect(clean.issues).toEqual([]);
  await page.addStyleTag({ content: 'section::after{content:"";position:absolute;inset:0}' });
  expect((await inspectGeometry(page)).issues).toEqual([
    expect.objectContaining({ rule: 'covered-target', target: 'Save' })
  ]);
});

test('B02 B06 numbered spans in wrapped pattern labels do not shift the single-line center', async ({ page }) => {
  await page.setContent(
    '<style>button{font:13px/20px sans-serif;width:76px;max-height:40px;border:0;padding:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}</style><button class="ant-btn" title="order ? item ? checkout ok"><span>order <mark data-slot="0">?1</mark> item <mark data-slot="1">?2</mark> checkout ok</span></button>'
  );
  const measured = await inspectGeometry(page);
  expect(measured.checks.glyphs).toBeGreaterThan(0);
  expect(measured.issues).toEqual([]);
  await page.locator('button').evaluate(el => el.setAttribute('title', 'Incomplete'));
  expect((await inspectGeometry(page)).issues.map(x => x.rule)).toContain('button-overflow');
});

test('A04 a compact search may share a border but must not overlap other toolbar actions', async ({ page }) => {
  await page.setContent(`<style>
    [role=toolbar],.ant-space-compact {display:flex;align-items:center}
    button,input{box-sizing:border-box;height:32px}
    .ant-space-compact button{margin-inline-start:-1px}
  </style>
  <div role="toolbar">
    <span class="ant-space-compact"><input class="ant-input" placeholder="Filter"><button>Search</button></span>
    <span><button>Refresh</button></span>
  </div>`);
  expect((await inspectGeometry(page)).issues).toEqual([]);
  await page.addStyleTag({ content: '[role=toolbar]>span:last-child{transform:translateX(-8px)}' });
  expect((await inspectGeometry(page)).issues).toContainEqual(
    expect.objectContaining({ rule: 'control-overlap', target: 'Search / Refresh', deltaPx: 8 })
  );
});
