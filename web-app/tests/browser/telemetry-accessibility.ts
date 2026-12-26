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

import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export async function checkWizardAccessibility(page: Page) {
  // Let clipboard notifications finish fading before measuring the page's text contrast.
  await expect(page.locator('.ant-message-notice')).toHaveCount(0);
  // Acknowledging the token re-enables controls whose disabled colors are still transitioning.
  await page.evaluate(async () => {
    const transitions = document.getAnimations().filter(animation => animation instanceof CSSTransition);
    await Promise.allSettled(transitions.map(animation => animation.finished));
  });
  const scan = await new AxeBuilder({ page })
    .withRules([
      'color-contrast',
      'heading-order',
      'link-in-text-block',
      'aria-allowed-attr',
      'aria-required-attr',
      'page-has-heading-one',
      'landmark-unique',
      'scrollable-region-focusable'
    ])
    .analyze();
  // Only rule IDs can appear in the report. Rendered command text can contain a credential.
  expect(scan.violations.map(issue => issue.id)).toEqual([]);
}
