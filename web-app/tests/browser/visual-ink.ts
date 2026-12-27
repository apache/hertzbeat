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

// B02 and B03. A centered line box can still draw text outside a control or its ancestors.
export function measureGlyphs(page: Page | Locator) {
  const fields = '.ant-btn,label,.ant-segmented-item,.ant-select-single,[data-metric-query-row],.ant-form-item-explain';
  return page.locator(fields).evaluateAll(roots => {
    const canvas = document.createElement('canvas').getContext('2d');
    if (!canvas) throw new Error('No canvas text metrics available');
    const range = document.createRange();
    const seen = new Set<Node>();
    const results = [];
    function band(node: Element, line: DOMRect) {
      let top = -Infinity,
        bottom = Infinity;
      for (let e: Element | null = node; e && e !== document.body; e = e.parentElement) {
        const css = getComputedStyle(e);
        if (css.clipPath !== 'none' || css.opacity === '0') return null;
        if (css.overflowY === 'visible') continue;
        if (css.overflowY === 'auto' || css.overflowY === 'scroll') break;
        if (e.clientHeight < 4) return null;
        const edge = e.getBoundingClientRect().top + e.clientTop;
        top = Math.max(top, edge);
        bottom = Math.min(bottom, edge + e.clientHeight);
      }
      if (line.bottom <= top || line.top >= bottom) return null;
      return { top, bottom };
    }
    function controlCenter(el: Element, line: DOMRect) {
      const control = el.closest('.ant-btn,.ant-segmented-item,.ant-select-single');
      if (!control) return null;
      const box = control.getBoundingClientRect();
      if (box.height > 48 || box.height < line.height || el.closest('.ant-select-selection-search')) return null;
      // Adjacent marked tokens can have single-line ranges in a wrapped two-line label.
      // Only single-line controls have one common text center. Clipping is checked for both.
      range.selectNodeContents(control);
      const wrapped = Array.from(range.getClientRects()).some(
        r => r.width > 1 && r.height > 1 && Math.abs(r.y + r.height / 2 - line.y - line.height / 2) > line.height / 2
      );
      return wrapped ? null : box.y + box.height / 2;
    }
    function glyph(node: Node) {
      const el = node.parentElement;
      const text = node.textContent?.trim();
      if (!el || !text || el.closest('svg,[aria-hidden=true],[inert],[hidden],details:not([open]) > :not(summary)'))
        return null;
      const css = getComputedStyle(el);
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }))
        return null;
      range.selectNodeContents(node);
      const lines = Array.from(range.getClientRects()).filter(rect => rect.width > 1 && rect.height > 1);
      if (lines.length !== 1) return null;
      const line = lines[0];
      const clip = band(el, line);
      if (!clip) return null;
      canvas!.font = [css.fontStyle, css.fontWeight, css.fontSize, css.fontFamily].join(' ');
      const actual = canvas!.measureText(text);
      const baseline = line.top + actual.fontBoundingBoxAscent;
      if (!Number.isFinite(baseline)) throw new Error('Font ascent unavailable');
      const top = baseline - actual.actualBoundingBoxAscent;
      const bottom = baseline + actual.actualBoundingBoxDescent;
      // Ignore the effect of descenders on apparent centering, but include them when checking clipping.
      const reference = canvas!.measureText(/[一-鿿]/u.test(text) ? '国' : 'H');
      const middle = baseline + (reference.actualBoundingBoxDescent - reference.actualBoundingBoxAscent) / 2;
      const center = controlCenter(el, line);
      return {
        target: text.slice(0, 48),
        x: line.x,
        y: line.y,
        dy: center === null ? null : middle - center,
        clipped: Math.max(0, clip.top - top, bottom - clip.bottom)
      };
    }
    for (const root of roots) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (seen.has(node)) continue;
        seen.add(node);
        const metric = glyph(node);
        if (metric) results.push(metric);
      }
    }
    return results;
  });
}

export function measureButtons(surface: Page | Locator) {
  return surface.locator('.ant-btn').evaluateAll(elements => {
    function artwork(svg: SVGSVGElement | null, box: DOMRect) {
      if (!svg) return null;
      const glyph = svg.getBoundingClientRect();
      if (!glyph.width || !glyph.height) return null;
      const cx = glyph.x + glyph.width / 2,
        cy = glyph.y + glyph.height / 2;
      const matrix = svg.getScreenCTM(),
        drawing = svg.getBBox();
      // A centered viewBox can contain misaligned artwork.
      const ink =
        matrix && drawing.width && drawing.height && !svg.closest('.anticon-spin')
          ? new DOMPoint(drawing.x + drawing.width / 2, drawing.y + drawing.height / 2).matrixTransform(matrix).y - cy
          : null;
      return { dx: cx - box.x - box.width / 2, dy: cy - box.y - box.height / 2, ink };
    }
    function clampedLabel(el: Element) {
      const title = el.getAttribute('title')?.trim();
      if (!title) return false;
      if (title === el.textContent?.trim()) return true;
      // Pattern templates number their '?' placeholders only in the highlighted view.
      const copy = el.cloneNode(true) as Element;
      for (const slot of Array.from(copy.querySelectorAll('mark[data-slot]'))) {
        if (slot.textContent === '?' + String(Number(slot.getAttribute('data-slot')) + 1)) slot.replaceWith('?');
      }
      return title === copy.textContent?.trim();
    }
    function overflow(el: Element, style: CSSStyleDeclaration) {
      const lines = parseInt(style.webkitLineClamp, 10);
      // A declared clamp with a complete, recoverable label may omit whole lines only.
      const recoverable = lines > 0 && style.overflowY === 'hidden' && clampedLabel(el);
      const expected = recoverable
        ? Math.min(el.scrollHeight, lines * parseFloat(style.lineHeight) || Infinity)
        : el.scrollHeight;
      return Math.max(0, el.scrollWidth - el.clientWidth, expected - el.clientHeight);
    }

    return elements.flatMap(el => {
      const box = el.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1 || box.height > 48) return [];
      if (
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) ||
        el.closest('[hidden],[inert],[aria-hidden=true],details:not([open]) > :not(summary)')
      )
        return [];
      const label = el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent?.trim() || el.localName;
      return [
        {
          x: box.x,
          y: box.y,
          target: label.slice(0, 48),
          icon: artwork(el.querySelector('svg'), box),
          iconOnly: el.matches('.ant-btn-icon-only'),
          overflow: overflow(el, getComputedStyle(el))
        }
      ];
    });
  });
}
