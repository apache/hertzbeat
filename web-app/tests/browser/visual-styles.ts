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

import { expect, type Locator } from '@playwright/test';
import tokens from '../../src/shared/theme/visual-tokens.json' with { type: 'json' };

type Theme = 'default' | 'dark';

function themeColor(theme: Theme, key: 'bg-hover' | 'text-muted' | 'text-secondary') {
  const value = (theme === 'dark' ? tokens.dark : tokens.light)[key];
  const channels = [1, 3, 5].map(start => Number.parseInt(value.slice(start, start + 2), 16));
  return 'rgb(' + channels.join(', ') + ')';
}

export function contrastRatio(textColor: string, surfaceColor: string) {
  function luminance(css: string) {
    const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(css);
    const channels = rgb ?? /^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(css);
    if (!channels) throw new Error(`Expected an opaque RGB color, received ${css}`);
    function channel(value: string) {
      const s = Number(value) / (rgb ? 255 : 1);
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }
    return 0.2126 * channel(channels[1]) + 0.7152 * channel(channels[2]) + 0.0722 * channel(channels[3]);
  }
  const text = luminance(textColor);
  const surface = luminance(surfaceColor);
  return (Math.max(text, surface) + 0.05) / (Math.min(text, surface) + 0.05);
}

// These pilot surfaces use solid backgrounds. Follow transparent wrappers to
// the painted surface. Do not assume that a dark or light theme ensures contrast.
export async function checkLegibility(fields: Locator, pseudo?: '::placeholder') {
  const colors = await fields.evaluateAll(
    (nodes, part) =>
      nodes.map(node => {
        const text = getComputedStyle(node, part);
        let background = '';
        for (let el: Element | null = node; el; el = el.parentElement) {
          const style = getComputedStyle(el);
          if (style.backgroundImage !== 'none') throw new Error('Expected a solid field background');
          if (style.backgroundColor === 'rgba(0, 0, 0, 0)') continue;
          background = style.backgroundColor;
          break;
        }
        return { color: text.color, opacity: text.opacity, background };
      }),
    pseudo
  );
  expect(colors.length, fields.toString()).toBeGreaterThan(0);
  for (const ink of colors) {
    expect.soft(ink.opacity, fields.toString()).toBe('1');
    expect.soft(contrastRatio(ink.color, ink.background), fields.toString()).toBeGreaterThanOrEqual(4.5);
  }
  return colors;
}

export async function checkFieldHints(scope: Locator, theme: Theme) {
  const fields = scope.locator('input.ant-input[placeholder]:placeholder-shown:enabled:visible');
  for (const hint of await checkLegibility(fields, '::placeholder'))
    expect.soft(hint.color, fields.toString()).toBe(themeColor(theme, 'text-muted'));
}

export async function checkActionSurface(area: Locator) {
  const surface = await area.evaluate(el => ({
    shadow: getComputedStyle(el).boxShadow,
    nestedCards: !!el.closest('.ant-card .ant-card')
  }));
  expect.soft(surface, area.toString()).toEqual({ shadow: 'none', nestedCards: false });
}
