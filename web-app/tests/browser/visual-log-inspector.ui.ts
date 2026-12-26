/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { expectReachable } from './visual-interactions';
import { openVisualPage } from './visual-page';

test('a selected log sample opens an interactive editor above the full-width inspector', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openVisualPage(page, 'explore-logs', 'en-US');
  await page.locator('[data-log-index="0"]').first().click();
  const tap = page.getByRole('button', { name: 'Tap to Parse' });
  const inspector = page.getByRole('dialog').filter({ has: tap });
  const sample = inspector.locator('[data-field="body"] [data-log-finding-text]').first();
  await sample.scrollIntoViewIfNeeded();
  await sample.evaluate(element => {
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 4);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const extract = page.getByRole('button', { name: 'Extract selection' });
  await expectReachable(extract);
  await extract.click();
  const editor = page.getByRole('dialog').filter({ has: page.getByLabel('Sample text', { exact: true }) });
  await expect(editor.getByLabel('Sample text', { exact: true })).toHaveValue(/Controlled log/);
  const preview = editor.getByRole('button', { name: 'Preview', exact: true });
  await expect(preview).toBeEnabled();
  await preview.scrollIntoViewIfNeeded();
  await expectReachable(preview);
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);
  await expect(tap).toBeEnabled();
});
