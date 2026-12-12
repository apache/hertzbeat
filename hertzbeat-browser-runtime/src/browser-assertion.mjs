/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { hasRenderedText, observedPageResponse } from './page-readiness.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const types = new Set(['assertText', 'assertElement', 'assertRequest']);
export const isBrowserAssertion = type => types.has(type);

export function normalizeBrowserAssertion(step, version) {
  const { type, target } = step;
  const exactStatus = type === 'assertRequest' && Object.hasOwn(step, 'value');
  if (version !== 2 || Object.keys(step).length !== (exactStatus ? 3 : 2) || typeof target !== 'string'
    || !target.trim() || target.length > 500 || /[\u0000-\u001f\u007f\u2028\u2029]/u.test(target)) {
    throw new Error('unsupported_step');
  }
  const text = target.trim();
  if (type === 'assertRequest' && (!text.startsWith('/') || text.startsWith('//') || /[\s?#\\]/u.test(text))) {
    throw new Error('unsupported_step');
  }
  if (exactStatus && (typeof step.value !== 'string' || !/^[1-5][0-9]{2}$/.test(step.value))) {
    throw new Error('unsupported_step');
  }
  return exactStatus ? { type, target: text, value: step.value } : { type, target: text };
}

/** Inspect the current document and its observed requests without reading inputs or issuing a request. */
async function matchesBrowserState(page, step, responses) {
  if (step.type === 'assertRequest') {
    const response = observedPageResponse(page, responses, step.target);
    return response?.finished && !response.failed
      && (step.value ? response.status === Number(step.value) : response.status >= 200 && response.status < 300);
  } else if (step.type === 'assertText') {
    return hasRenderedText(page, step.target);
  } else {
    // Use native CSS grammar so a stored target is never interpreted as a Playwright selector chain.
    const passed = await page.evaluate(selector => {
      let elements;
      try { elements = document.querySelectorAll(selector); } catch { return null; }
      return Array.from(elements).some(element => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === 'visible';
      });
    }, step.target);
    if (passed === null) throw new Error('unsupported_step');
    return passed;
  }
}

export async function assertBrowserState(page, step, responses, waitMs = 0) {
  const deadline = performance.now() + Math.min(5000, waitMs);
  while (!await matchesBrowserState(page, step, responses)) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error('assertion_failed');
    await delay(Math.min(100, remaining));
  }
}
