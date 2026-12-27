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

import { expect, type Locator, type Page } from '@playwright/test';
import { settleVisualPage } from './visual-page';

export async function rect(item: Locator) {
  await expect(item).toBeVisible();
  const box = await item.boundingBox();
  if (!box) throw new Error('Expected a rendered control');
  return { ...box, right: box.x + box.width, bottom: box.y + box.height, center: box.y + box.height / 2 };
}

export async function resize(page: Page, width: number, height = 901) {
  await page.setViewportSize({ width, height });
  await settleVisualPage(page);
  const excess = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(excess, 'document overflow at ' + String(width)).toBeLessThanOrEqual(1);
}

export async function expectReachable(item: Locator) {
  await expect(item).toBeInViewport({ ratio: 0.99 });
  expect(
    await item.evaluate(el => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const target = document.elementFromPoint(left + width / 2, top + height / 2);
      return el.contains(target);
    }),
    'control should receive the pointer'
  ).toBe(true);
}

// Resolve intercepted requests on demand. Always release a pending request in a finally block.
export function responseGate() {
  let release!: () => void;
  const pending = new Promise<void>(resolve => {
    release = resolve;
  });
  return { pending, release };
}

export function scrollPositions(item: Locator) {
  return item.evaluate(el => {
    const positions = [window.scrollX, window.scrollY];
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (/(auto|scroll)/u.test(getComputedStyle(node).overflow)) positions.push(node.scrollLeft, node.scrollTop);
    }
    return positions;
  });
}

// Use absolute fixture windows and native Date when checking a named time zone.
export async function observeCanvasClock(page: Page) {
  await page.addInitScript(() => {
    const draw = Reflect.get(CanvasRenderingContext2D.prototype, 'fillText');
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (/^\d{2}:\d{2}:\d{2}$/.test(text)) this.canvas.dataset.axisClock = text;
      draw.call(this, text, ...args);
    };
  });
}
