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

import type { Locator } from '@playwright/test';

// Toolbar edges can use an opaque inner ring inside a clipping scrollport.
export function focusIssues(button: Locator) {
  return button.evaluate(el => {
    const issues: string[] = [];
    if (document.activeElement !== el || !el.matches(':focus-visible')) issues.push('focus-lost');
    function focusExtent(style: CSSStyleDeclaration) {
      const width = ['none', 'hidden'].includes(style.outlineStyle) ? 0 : parseFloat(style.outlineWidth);
      if (width && style.outlineColor !== 'rgba(0, 0, 0, 0)')
        return Math.max(0, width + parseFloat(style.outlineOffset));
      const ring = style.boxShadow;
      const inset =
        ring.includes('inset') &&
        ring.includes('0px 0px 0px 2px') &&
        ring.includes('rgb(') &&
        ring.includes(style.borderTopColor) &&
        style.borderTopColor !== style.backgroundColor;
      if (!inset) issues.push('focus-invisible');
      return 0;
    }
    const extent = focusExtent(getComputedStyle(el));
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (!hit || !el.contains(hit)) issues.push('focus-covered');
    const bounds = { left: 0, right: innerWidth, top: 0, bottom: innerHeight };
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const clip = getComputedStyle(parent);
      const rect = parent.getBoundingClientRect();
      if (clip.overflowX !== 'visible') {
        bounds.left = Math.max(bounds.left, rect.left + parent.clientLeft);
        bounds.right = Math.min(bounds.right, rect.left + parent.clientLeft + parent.clientWidth);
      }
      if (clip.overflowY !== 'visible') {
        bounds.top = Math.max(bounds.top, rect.top + parent.clientTop);
        bounds.bottom = Math.min(bounds.bottom, rect.top + parent.clientTop + parent.clientHeight);
      }
    }
    const room = Math.min(
      box.left - bounds.left,
      bounds.right - box.right,
      box.top - bounds.top,
      bounds.bottom - box.bottom
    );
    if (room < extent - 1) issues.push('focus-clipped');
    return issues;
  });
}
