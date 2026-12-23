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

const controls = [
  '.ant-btn',
  '.ant-input-affix-wrapper',
  '.ant-select-single',
  '.ant-input-number',
  '.ant-picker',
  'input.ant-input',
  'select',
  'button',
  'a[role=button]'
].join(',');

const toolbars = [
  '[role=toolbar]',
  '[data-hb-operational-command-bar]',
  '[data-hb-operational-page-actions]',
  '[data-hb-operational-form-actions]',
  '[data-signal-result-toolbar]'
].join(',');

const fields = '.ant-btn,.ant-input,.ant-input-affix-wrapper,.ant-select-single';
const selectors = {
  controls,
  toolbars,
  flexControls: fields + ',.ant-picker',
  searchControls: `:is(${fields}):not(.ant-btn-sm,.ant-input-sm,.ant-input-affix-wrapper-sm,.ant-select-sm)`,
  excluded: '[role=switch],.ant-btn-link,[role=tab],[role=checkbox],[role=radio]'
};

// Read CSS pixels from the running page. Inner inputs belong to the surrounding compound control.
export async function measureControls(page: Page | Locator) {
  const candidates = page.locator(controls);
  const readings = await candidates.evaluateAll(sampleControls, selectors);
  for (const reading of readings) {
    if (reading.hit === false) {
      reading.hit = await candidates.nth(reading.coveredIndex).evaluate(revealUnderFooter, reading);
    }
  }
  return readings;
}

// A sticky footer can shorten the document scrollport. Test a fully concealed
// field again after scrolling and leave partial obstructions visible in the report.
function revealUnderFooter(el: Element, initial: { x: number; y: number }) {
  const center = (rect: DOMRect) => document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
  const receives = (node: Element | null) =>
    el.contains(node) || (node instanceof HTMLLabelElement && node.control === el);
  const box = el.getBoundingClientRect();
  if (box.x !== initial.x || box.y !== initial.y) return false;
  const footer = center(box)?.closest('footer');
  if (!footer || footer.contains(el) || getComputedStyle(footer).position !== 'sticky') return false;
  const area = footer.getBoundingClientRect();
  if (box.top < area.top || box.bottom > area.bottom || Math.abs(area.bottom - innerHeight) > 1) return false;
  const start = window.scrollY;
  try {
    window.scrollBy({ top: Math.ceil(box.bottom - area.top) + 1, behavior: 'instant' });
    const revealed = el.getBoundingClientRect();
    if (revealed.top < 0 || revealed.bottom > footer.getBoundingClientRect().top) return false;
    return receives(center(revealed));
  } finally {
    window.scrollTo({ top: start, behavior: 'instant' });
  }
}

// Executed in the browser. Read groups, hit targets and boundaries in the same frame.
function sampleControls(elements: Element[], rules: typeof selectors) {
  const groups = new Map<Element, number>();
  function boundary(el: Element, box: DOMRect) {
    let clipped = 0;
    let onScreen = Math.min(box.top, box.left, innerHeight - box.bottom, innerWidth - box.right) >= 0;
    for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const axes = [style.overflowX, style.overflowY];
      if (axes.every(value => value === 'visible')) continue;
      const frame = parent.getBoundingClientRect();
      const left = frame.x + parent.clientLeft,
        top = frame.y + parent.clientTop;
      const losses = [
        Math.max(left - box.left, box.right - left - parent.clientWidth),
        Math.max(top - box.top, box.bottom - top - parent.clientHeight)
      ];
      for (const [axis, mode] of axes.entries()) {
        if (mode === 'visible' || losses[axis] <= 1) continue;
        if (losses[axis] >= [box.width, box.height][axis] / 2) onScreen = false;
        // Scroll containers can reveal a partially visible item. A closed disclosure cannot.
        if (['auto', 'scroll'].includes(mode) || losses[axis] >= [box.width, box.height][axis] - 1)
          return { clipped, onScreen };
        clipped = Math.max(clipped, losses[axis]);
      }
    }
    return { clipped, onScreen };
  }
  function pointerTarget(el: Element, box: DOMRect, onScreen: boolean) {
    if (
      !onScreen ||
      el.matches(':disabled,[aria-disabled=true],.ant-select-disabled') ||
      getComputedStyle(el).pointerEvents === 'none'
    )
      return null;
    const node = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (node && el.contains(node)) return true;
    return node instanceof HTMLLabelElement && node.control === el;
  }
  function group(el: Element) {
    // A nested Compact group can overlap adjacent toolbar actions even when its own children fit.
    const compact = el.closest('.ant-space-compact');
    const bar = el.closest(rules.toolbars) ?? compact;
    const container = bar ?? el.parentElement;
    if (!container) return null;
    if (!bar && (!el.matches(rules.flexControls) || !getComputedStyle(container).display.includes('flex'))) return null;
    if (!groups.has(container)) groups.set(container, groups.size);
    const search = bar?.matches('[data-hb-operational-command-bar][role=search]') && el.matches(rules.searchControls);
    return { id: groups.get(container)!, explicit: Boolean(bar), compact: Boolean(compact), search };
  }
  function name(el: Element) {
    const label =
      el.getAttribute('aria-label') ||
      el.getAttribute('title') ||
      el.getAttribute('placeholder') ||
      el.querySelector('input')?.getAttribute('placeholder') ||
      el.textContent?.trim() ||
      el.querySelector('[role=img]')?.getAttribute('aria-label') ||
      el.localName;
    return label.replace(/\s+/gu, ' ').trim().slice(0, 48);
  }
  return elements
    .filter(el => {
      const r = el.getBoundingClientRect();
      return (
        Math.min(r.width, r.height) > 1 &&
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) &&
        !el.closest('[hidden],[inert],[aria-hidden=true],details:not([open]) > :not(summary)') &&
        !el.parentElement?.closest(rules.controls)
      );
    })
    .map(el => {
      const box = el.getBoundingClientRect();
      const { x, y, width, height, bottom, right } = box;
      const bounds = { x, y, width, height, bottom, right };
      const button = el.matches('.ant-btn:not(.ant-btn-icon-only)');
      const style = getComputedStyle(el);
      const { clipped, onScreen } = boundary(el, box);
      const typography =
        button && el.textContent?.trim()
          ? { size: parseFloat(style.fontSize), line: parseFloat(style.lineHeight) || 0 }
          : null;
      const comparable = height >= 24 && height <= 48 && !el.matches(rules.excluded);
      const hit = comparable ? pointerTarget(el, box, onScreen) : null;
      return {
        ...bounds,
        coveredIndex: hit === false ? elements.indexOf(el) : -1,
        target: name(el),
        center: y + height / 2,
        group: comparable ? group(el) : null,
        typography,
        clipped: comparable ? clipped : 0,
        hit
      };
    });
}

export function measureText(page: Page | Locator) {
  return page.locator('label,.ant-btn').evaluateAll(elements => {
    function textLine(el: Element) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const lines: DOMRect[] = [];
      while (walker.nextNode()) {
        const part = walker.currentNode;
        if (!part.textContent?.trim() || part.parentElement?.closest('svg,[aria-hidden=true]')) continue;
        range.selectNodeContents(part);
        lines.push(...Array.from(range.getClientRects()).filter(r => r.width > 1 && r.height > 1));
      }
      return lines.length && lines.every(r => Math.abs(r.top + r.height / 2 - lines[0].top - lines[0].height / 2) <= 1)
        ? lines[0]
        : null;
    }
    function field(el: Element) {
      if (!(el instanceof HTMLLabelElement)) return el;
      const input = el.control;
      if (!input || input.matches('input[type=checkbox],input[type=radio]')) return null;
      return input.closest('.ant-input-affix-wrapper,.ant-select,.ant-picker,.ant-input-number') ?? input;
    }
    function beside(line: DOMRect, box: DOMRect) {
      return (
        line.right <= box.left + 1 && box.left - line.right <= 120 && line.bottom > box.top && line.top < box.bottom
      );
    }
    return elements.flatMap(el => {
      const box = field(el)?.getBoundingClientRect();
      if (!box || box.height < 14 || box.height > 48) return [];
      if (
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) ||
        el.closest('[hidden],[inert],[aria-hidden=true],details:not([open]) > :not(summary)')
      )
        return [];
      const line = textLine(el);
      if (!line) return [];
      const label = el instanceof HTMLLabelElement;
      if (label && !beside(line, box)) return [];
      return [
        {
          label,
          x: line.x,
          y: line.y,
          target: el.textContent?.trim().slice(0, 48) ?? el.localName,
          dy: line.top + line.height / 2 - box.top - box.height / 2
        }
      ];
    });
  });
}

export function measureResults(page: Page, frames = 1, contentSelector = '[data-trace-results] table thead') {
  return page.locator('[data-explore-logs-region=result],#explore-panel-traces').evaluateAll(
    async (regions, config) => {
      function box(el: Element | null) {
        if (!el) return null;
        const { x, y, width, height, bottom } = el.getBoundingClientRect();
        if (width <= 1 || height <= 1 || getComputedStyle(el).visibility !== 'visible') return null;
        return { x, y, width, bottom, center: y + height / 2, target: el.getAttribute('aria-label') || el.localName };
      }
      function leadingContent(region: Element, bar: Element | null) {
        const table = region.querySelector(config.contentSelector);
        // A refresh or failure can insert a status row above a retained table.
        const results = table?.closest('[data-trace-results]');
        const leading = Array.from(results?.children ?? []).find(item => box(item));
        return leading && !leading.contains(table) ? leading : (table ?? bar?.nextElementSibling);
      }
      function afterToolbar(region: Element, bar: Element | null) {
        const content = leadingContent(region, bar);
        const children = Array.from(bar?.children ?? [])
          .map(box)
          .filter(rect => rect !== null);
        const next = box(content ?? null);
        return next && children.length ? next.y - Math.max(...children.map(rect => rect.bottom)) : null;
      }
      function leadingControl(region: Element, isTrace: boolean) {
        const grouped = isTrace && region.querySelector('[data-trace-groups]');
        const toggle = 'button:has([data-facet-toggle-label])';
        const summary = isTrace ? region.querySelector('[data-signal-result-summary]') : null;
        return grouped
          ? region.querySelector('[data-trace-view-toolbar] .ant-select')
          : box(summary)
            ? summary
            : region.querySelector(isTrace ? '[data-signal-result-toolbar] ' + toggle : toggle);
      }
      const sample = () =>
        regions.flatMap(region => {
          const isTrace = region.id === 'explore-panel-traces';
          const filter = leadingControl(region, isTrace);
          const first = box(filter);
          if (!first || !filter) return [];
          const download = region.querySelector('button:has([data-result-export-label])');
          const bar = filter.closest('[data-signal-result-toolbar],[data-trace-view-toolbar]');
          return [
            {
              first,
              isTrace,
              pane: box(region.querySelector('[data-explore-region=results]')),
              last: box(download),
              together: Boolean(bar?.contains(download)),
              available: bar?.clientWidth ?? region.clientWidth,
              summary: box(bar?.querySelector('[data-signal-result-summary]') ?? null),
              gap: afterToolbar(region, bar)
            }
          ];
        });
      // Read every coordinate in one frame, even if another region is animating.
      const observations = sample();
      for (let frame = 1; frame < config.frames; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        observations.push(...sample());
      }
      return observations;
    },
    { frames, contentSelector }
  );
}

export function measureDocument(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const main = document.querySelector('main') ?? document.body;
    const states = Array.from(
      main.querySelectorAll(
        '[data-presentation][data-state],.ant-empty,.ant-alert-error,.ant-result-error,.ant-spin-spinning'
      )
    )
      .filter(el => el.getBoundingClientRect().height > 1 && getComputedStyle(el).visibility === 'visible')
      .map(
        el =>
          el.getAttribute('data-state') ??
          (el.matches('.ant-empty') ? 'empty' : el.matches('.ant-spin-spinning') ? 'loading' : 'error')
      );
    const state =
      ['loading', 'error', 'permission', 'unsupported', 'unavailable', 'no-match', 'empty'].find(value =>
        states.includes(value)
      ) ?? 'rendered';
    return { width: innerWidth, height: innerHeight, overflow: doc.scrollWidth - doc.clientWidth, state };
  });
}

export function unnamedActions(page: Page | Locator) {
  return page
    .getByRole('button', { name: /^$/u })
    .or(page.getByRole('link', { name: /^$/u }))
    .and(page.locator(':has(svg)'))
    .evaluateAll(elements =>
      elements
        .filter(el => el.getBoundingClientRect().width > 1 && getComputedStyle(el).opacity !== '0')
        .map(el => {
          const { x, y } = el.getBoundingClientRect();
          return { x, y, target: el.localName };
        })
    );
}
