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

import type { Locator, Page } from '@playwright/test';

import tokens from '../../src/shared/theme/visual-tokens.json' with { type: 'json' };
import { measureConsistency } from './visual-consistency';
import { measureButtons, measureGlyphs } from './visual-ink';
import { measureControls, measureDocument, measureResults, measureText, unnamedActions } from './visual-measurements';

type Target = { x: number; y: number; target: string };
type Control = Awaited<ReturnType<typeof measureControls>>[number];
type Result = Awaited<ReturnType<typeof measureResults>>[number];
type LayoutFinding = Target & { rule: string; deltaPx: number };

function round(n: number) {
  return Math.round(n * 10) / 10;
}

function createReport() {
  const issues: LayoutFinding[] = [];
  const checks = {
    controls: 0,
    hits: 0,
    glyphs: 0,
    typography: 0,
    icons: 0,
    ink: 0,
    labels: 0,
    text: 0,
    rows: 0,
    gaps: 0,
    groups: 0,
    results: 0
  };
  function report(el: Target, rule: string, delta: number, other?: Target) {
    issues.push({
      rule,
      target: other ? el.target + ' / ' + other.target : el.target,
      deltaPx: round(delta),
      x: round(el.x),
      y: round(el.y)
    });
  }
  return { checks, issues, report };
}

type Report = ReturnType<typeof createReport>;

function checkControl(el: Control, { checks, report }: Report) {
  checks.controls++;
  if (el.hit !== null) checks.hits++;
  if (el.clipped > 1) report(el, 'control-clipped', el.clipped);
  if (el.hit === false) report(el, 'covered-target', 0);
}

function checkButton(el: Awaited<ReturnType<typeof measureButtons>>[number], { checks, report }: Report) {
  if (el.overflow > 2) report(el, 'button-overflow', el.overflow);
  const icon = el.icon;
  if (!icon) return;
  checks.icons++;
  if (Math.abs(icon.dy) > 1) report(el, 'button-icon-center', icon.dy);
  if (el.iconOnly && Math.abs(icon.dx) > 1) report(el, 'button-icon-horizontal', icon.dx);
  if (icon.ink === null) return;
  checks.ink++;
  if (Math.abs(icon.ink) > 2) report(el, 'icon-ink-center', icon.ink);
}

function checkHeight(el: Control, next: Control, { checks, report }: Report) {
  checks.rows++;
  const difference = next.height - el.height;
  if (Math.abs(difference) > 1) report(el, 'row-height', difference, next);
}

function checkGap(el: Control, items: Control[], result: Report) {
  const { checks, report } = result;
  if (!el.group?.explicit || el.group.compact) return;
  const below = items
    .filter(other => other.y >= el.bottom - 1 && Math.min(other.right, el.right) - Math.max(other.x, el.x) > 1)
    .sort((a, b) => a.y - b.y)[0];
  if (!below) return;
  // A single-column search still pairs the same fields and actions as the wide toolbar.
  if (el.group.search && below.group?.search && !below.group.compact) checkHeight(el, below, result);
  checks.gaps++;
  const gap = below.y - el.bottom;
  const delta = gap - tokens.length['space-2'];
  // This is the nearest control in one column. A different column can contain
  // another row or a label in between. Measure excess space on whole rows.
  if (delta < -1) report(el, 'row-gap', delta, below);
}

function checkTypography(el: Control, next: Control, { checks, report }: Report) {
  if (!el.typography || !next.typography || el.group?.compact) return;
  checks.typography++;
  const size = next.typography.size - el.typography.size;
  const line = next.typography.line - el.typography.line;
  if (Math.abs(size) > 0.5) report(el, 'row-font-size', size, next);
  if (el.typography.line && next.typography.line && Math.abs(line) > 1) report(el, 'row-line-height', line, next);
}

function checkGroup(items: Control[], result: Report) {
  if (items.length < 2) return;
  const { checks, report } = result;
  checks.groups++;
  const sorted = items.sort((a, b) => a.x - b.x);
  for (const [index, el] of sorted.entries()) {
    checkGap(el, items, result);
    const next = sorted
      .slice(index + 1)
      .find(
        other => Math.min(el.bottom, other.bottom) - Math.max(el.y, other.y) > Math.min(el.height, other.height) / 2
      );
    if (!next || (!el.group?.explicit && next.x - el.right > 24)) continue;
    checkHeight(el, next, result);
    checkTypography(el, next, result);
    const dy = next.center - el.center;
    if (el.right > next.x + 1) report(el, 'control-overlap', el.right - next.x, next);
    if (Math.abs(dy) > 1) report(el, 'row-center', dy, next);
  }
}

function measureCommandGaps(surface: Page | Locator) {
  return surface.locator('[data-hb-operational-command-bar],[data-monitor-history-tray]').evaluateAll(bands => {
    function inFlow(el: Element) {
      const { width, height } = el.getBoundingClientRect();
      const { visibility, position } = getComputedStyle(el);
      return width > 1 && height > 1 && visibility === 'visible' && position !== 'absolute' && position !== 'fixed';
    }
    function gapScale(band: Element, next: Element, history: boolean): 'space-3' | 'space-4' | 'space-2' {
      const parent = band.parentElement;
      if (history || !parent) return 'space-2';
      const section =
        parent.matches('[data-hb-operational-page]') ||
        (next.matches('[data-hb-operational-result-region]') && parent.matches('section'));
      if (!section) return 'space-2';
      return parent.matches('[data-mode=workspace]') ? 'space-3' : 'space-4';
    }
    return bands.flatMap(band => {
      if (!inFlow(band)) return [];
      let next = band.nextElementSibling;
      while (next && !inFlow(next)) next = next.nextElementSibling;
      if (!next) return [];
      const history = band.hasAttribute('data-monitor-history-tray');
      // A disclosure or a wrapper without a visible edge is not the start of the results.
      if (
        !history &&
        !next.matches(
          '[data-hb-operational-result-region],[data-hb-operational-command-bar],.ant-table-wrapper,table'
        ) &&
        !parseFloat(getComputedStyle(next).borderTopWidth)
      )
        return [];
      const { x, y, right, bottom } = band.getBoundingClientRect();
      const content = next.getBoundingClientRect();
      if (Math.min(right, content.right) - Math.max(x, content.left) <= 1) return [];
      const padding = history ? 0 : parseFloat(getComputedStyle(band).paddingBottom);
      const scale = gapScale(band, next, history);
      return [{ x, y, scale, target: history ? 'history' : 'command bar', gap: content.y - bottom + padding }];
    });
  });
}

function checkResultGap(first: Target, gap: number, { checks, report }: Report, expected = tokens.length['space-2']) {
  checks.gaps++;
  if (Math.abs(gap - expected) > 1) report(first, 'result-gap', gap - expected);
}

function checkResult({ first, last, gap, available, summary, together, isTrace }: Result, result: Report) {
  const { checks, report } = result;
  checks.results++;
  if (!isTrace && first.width > available / 2) report(first, 'stretched-filter', first.width - available / 2);
  if (last) {
    const dy = last.center - first.center;
    if (!together) report(last, 'detached-export', dy, first);
    if ((available >= 760 || summary) && Math.abs(dy) > 1) report(last, 'result-row-center', dy, first);
    if (summary && Math.abs(summary.center - last.center) > 1)
      report(last, 'result-summary-center', summary.center - last.center, summary);
  }
  if (gap !== null) checkResultGap(first, gap, result);
}

function checkText(
  glyphs: Awaited<ReturnType<typeof measureGlyphs>>,
  fields: Awaited<ReturnType<typeof measureText>>,
  { checks, report }: Report
) {
  for (const glyph of glyphs) {
    checks.glyphs++;
    if (glyph.dy !== null && Math.abs(glyph.dy) > 2.5) report(glyph, 'glyph-center', glyph.dy);
    if (glyph.clipped > 1) report(glyph, 'glyph-clipped', glyph.clipped);
  }
  for (const field of fields) {
    if (field.label) checks.labels++;
    else checks.text++;
    if (Math.abs(field.dy) > 2) report(field, field.label ? 'label-center' : 'button-text-center', field.dy);
  }
}

export async function inspectGeometry(page: Page) {
  // A modal must obscure background targets. Continue testing every action inside the top layer.
  const modal = page
    .locator('[role=dialog][aria-modal=true]:visible,[role=alertdialog][aria-modal=true]:visible')
    .last();
  const surface = (await modal.count()) ? modal : page;
  const [doc, controls, fields, results, unnamed, glyphs, buttons, gaps, consistency] = await Promise.all([
    measureDocument(page),
    measureControls(surface),
    measureText(surface),
    measureResults(page),
    unnamedActions(surface),
    measureGlyphs(surface),
    measureButtons(surface),
    measureCommandGaps(surface),
    measureConsistency(surface)
  ]);
  const result = createReport();
  const { checks, issues, report } = result;
  if (doc.overflow > 1) report({ target: 'document', x: 0, y: 0 }, 'page-overflow', doc.overflow);
  for (const el of unnamed) report(el, 'unnamed-icon', 0);
  for (const button of buttons) checkButton(button, result);
  checkText(glyphs, fields, result);
  const groups = new Map<number, Control[]>();
  for (const el of controls) {
    checkControl(el, result);
    if (!el.group) continue;
    const group = groups.get(el.group.id) ?? [];
    group.push(el);
    groups.set(el.group.id, group);
  }
  for (const items of groups.values()) checkGroup(items, result);
  for (const value of results) checkResult(value, result);
  for (const band of gaps) checkResultGap(band, band.gap, result, tokens.length[band.scale]);
  for (const finding of consistency.findings) report(finding, finding.rule, finding.delta);
  return {
    width: doc.width,
    height: doc.height,
    state: doc.state,
    checks: { ...checks, ...consistency.counts },
    issues
  };
}
