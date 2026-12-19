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

const actions = [
  '[data-hb-operational-page-actions]',
  '[data-hb-operational-command-bar]',
  '[data-hb-operational-form-actions]',
  '[data-explore-essential-filters]',
  '[data-explore-advanced-fields]',
  '[data-signal-result-toolbar]',
  '[data-hb-action-toolbar]'
].join(',');
const fields = [
  '.ant-btn:not(.ant-btn-link,[data-hb-action=diagnostic])',
  'input.ant-input',
  '.ant-input-affix-wrapper',
  '.ant-select-single',
  '.ant-input-number',
  '.ant-picker',
  '.ant-radio-group:has(.ant-radio-button-wrapper)'
].join(',');
const groups = [
  actions,
  '[role=toolbar]',
  '[data-hb-operational-command-primary]',
  '[data-hb-operational-command-secondary]',
  '[data-signal-view-slot]',
  '[data-signal-time-toolbar]',
  '[data-log-result-tools]'
].join(',');

type Selectors = { actions: string; fields: string; groups: string };
type Target = { x: number; y: number; target: string };

function readAreas(areas: Element[], { actions, fields, groups }: Selectors) {
  function visible(el: Element) {
    const { width, height } = el.getBoundingClientRect();
    return (
      Math.min(width, height) > 1 &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) &&
      !el.closest('[hidden],[inert],[aria-hidden=true],details:not([open]) > :not(summary)')
    );
  }
  function target(el: Element) {
    const { x, y, width, height, right, bottom } = el.getBoundingClientRect();
    const label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || el.localName;
    const title = el.matches('h1,h2,h3,h4,h5,h6,strong,[role=heading]');
    return { x, y, width, height, right, bottom, title, target: label.trim().slice(0, 48) };
  }
  function corners(el: Element, style: CSSStyleDeclaration) {
    if (
      !el.matches('.ant-btn') ||
      el.matches('.ant-btn-text,.ant-btn-circle,.ant-btn-round,.ant-btn-compact-item,.ant-input-search-button') ||
      el.closest('.ant-space-compact')
    )
      return [];
    return [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius
    ].map(s => parseFloat(s));
  }
  function control(el: Element) {
    const style = getComputedStyle(el);
    const fieldHeight = Boolean(style.getPropertyValue('--hb-field-height'));
    const passport =
      !!el.closest('[data-passport-page],[aria-labelledby=session-lock-title]') &&
      matchMedia('(min-width: 960px)').matches;
    return {
      ...target(el),
      toolbar: el.matches('[data-hb-action=toolbar]'),
      small: el.matches(
        '.ant-btn-sm,.ant-select-sm,.ant-input-sm,.ant-input-affix-wrapper-sm,.ant-input-number-sm,.ant-picker-small'
      ),
      passport,
      large: el.matches(
        '.ant-btn-lg,.ant-select-lg,.ant-input-lg,.ant-input-affix-wrapper-lg,.ant-input-number-lg,.ant-picker-large'
      ),
      aligned: fieldHeight && !!el.closest(actions),
      plainForm: !!el.closest('.ant-form-item') && !fieldHeight && !el.closest(actions),
      compactBar: !!el.closest('[data-hb-action-toolbar=compact]'),
      icon: el.matches('.ant-btn-icon-only'),
      button: el.matches('.ant-btn'),
      radio: el.matches('.ant-radio-group'),
      primary: el.matches('.ant-btn-primary:not(.ant-btn-background-ghost,[aria-pressed])'),
      radius: corners(el, style),
      fontSize: parseFloat(style.fontSize),
      lineHeight: parseFloat(style.lineHeight) || 0
    };
  }
  function flow(parent: Element): ReturnType<typeof target>[] {
    return Array.from(parent.children).flatMap(el => {
      const css = getComputedStyle(el);
      if (css.display === 'contents') return flow(el);
      if (!visible(el) || ['absolute', 'fixed'].includes(css.position)) return [];
      return [target(el)];
    });
  }
  function controls(area: Element) {
    if (!area.matches(actions + ',.ant-form-item')) return [];
    return Array.from(area.querySelectorAll(fields))
      .filter(
        el => visible(el) && !el.parentElement?.closest(fields) && el.closest(actions + ',.ant-form-item') === area
      )
      .map(control);
  }
  const rows = areas.filter(visible).map(area => {
    const css = getComputedStyle(area);
    const layout = area.matches(groups) && /flex|grid/.test(css.display);
    const flexible =
      css.justifyContent.startsWith('space-') || (area.matches('[role=toolbar]') && !area.matches(actions));
    return { ...target(area), flexible, children: layout ? flow(area) : [], controls: controls(area) };
  });
  return {
    touch: matchMedia('(max-width: 700px), (pointer: coarse)').matches,
    compact: document.documentElement.dataset.theme === 'compact',
    rows
  };
}

type Areas = ReturnType<typeof readAreas>;
type Area = Areas['rows'][number];
const size = tokens.length;

// Compare against the checked-in scale. Reading both sides from the same CSS
// variable would miss a bad inherited height affecting an entire row.
function compare({ touch, compact, rows }: Areas) {
  const findings: (Target & { rule: string; delta: number })[] = [];
  const counts = { dimensions: 0, shapes: 0, spacing: 0, hierarchy: 0 };
  function check(el: Target, kind: keyof typeof counts, rule: string, delta: number, tolerance = 1) {
    counts[kind]++;
    if (Math.abs(delta) > tolerance) findings.push({ x: el.x, y: el.y, target: el.target, rule, delta });
  }
  function expectedHeight(el: Area['controls'][number], dense: boolean) {
    if (el.passport) return size['control-height-passport'];
    if (el.large) return size['control-height-lg'];
    if (touch && !el.plainForm) return size['control-height-touch'];
    return size[compact || dense || el.compactBar ? 'control-height-sm' : 'control-height-regular'];
  }
  function dimensions(el: Area['controls'][number]) {
    const dense = (el.small || el.toolbar) && !el.aligned && !el.compactBar;
    const expected = expectedHeight(el, dense);
    check(el, 'dimensions', 'control-height', el.height - expected);
    if (el.icon) check(el, 'dimensions', 'icon-button-width', el.width - expected);
    else if (!el.large && !el.passport && !el.radio) {
      const small = dense && el.button;
      check(
        el,
        'dimensions',
        'control-font-size',
        el.fontSize - size[small ? 'font-size-secondary' : 'font-size-body'],
        0.5
      );
      check(
        el,
        'dimensions',
        'control-line-height',
        el.lineHeight - size[small ? 'line-height-secondary' : 'line-height-body']
      );
    }
  }
  function shape(el: Area['controls'][number]) {
    if (!el.radius.length) return;
    const expected = size[el.small && !el.toolbar ? 'space-1' : 'radius-control'];
    const worst = el.radius.map(n => n - expected).sort((a, b) => Math.abs(b) - Math.abs(a))[0];
    check(el, 'shapes', 'control-radius', worst, 0.5);
  }
  function rhythm({ children, flexible }: Area) {
    let bottom = -Infinity;
    for (const rect of [...children].sort((a, b) => a.y - b.y)) {
      if (Number.isFinite(bottom) && rect.y >= bottom - 1) {
        check(rect, 'spacing', 'row-gap', rect.y - bottom - size['space-2']);
      }
      bottom = Math.max(bottom, rect.bottom);
    }
    if (flexible) return;
    for (let i = 1; i < children.length; i++) {
      const a = children[i - 1],
        b = children[i];
      // Headings can leave free space before an end-aligned group of actions.
      if (a.title || b.title || Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) <= 1) continue;
      const gap = Math.max(b.x - a.right, a.x - b.right);
      check(b, 'spacing', 'column-gap', gap - size['space-2']);
    }
  }
  for (const area of rows) {
    rhythm(area);
    for (const el of area.controls) {
      dimensions(el);
      shape(el);
    }
    if (area.controls.some(el => el.button)) counts.hierarchy++;
    for (const extra of area.controls.filter(el => el.primary).slice(1)) {
      findings.push({ x: extra.x, y: extra.y, target: extra.target, rule: 'multiple-primary', delta: 0 });
    }
  }
  return { counts, findings };
}

export async function measureConsistency(surface: Page | Locator) {
  const regions = surface.locator(groups + ',.ant-form-item');
  return compare(await regions.evaluateAll(readAreas, { actions, fields, groups }));
}
