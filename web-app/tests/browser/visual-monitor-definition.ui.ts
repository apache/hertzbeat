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

import { expect, test } from '@playwright/test';
import { responseGate } from './visual-interactions';
import { openVisualPage } from './visual-page';

for (const operation of ['create', 'update'] as const) {
  test('monitor definition ' + operation + ' keeps undo after validation without saving', async ({ page }) => {
    const item = {
      app: 'mysql',
      label: 'MySQL',
      origin: 'override',
      editable: true,
      deletable: true,
      hidden: false,
      revision: 'a'.repeat(64)
    };
    const gate = responseGate();
    const sent: string[] = [];
    await openVisualPage(page, 'monitor-definitions', 'en-US', 'default', async () => {
      await page.route('**/api/monitor-definitions/v1/**', async route => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        if (request.method() !== 'GET') sent.push(request.method() + ' ' + path);
        if (path.endsWith('/validate')) {
          await gate.pending;
          return route.fulfill({
            json: { code: 0, msg: null, data: { schemaVersion: 1, valid: true, app: 'mysql', origin: 'override' } }
          });
        }
        const data = path.endsWith('/catalog')
          ? { schemaVersion: 1, items: [item] }
          : { schemaVersion: 1, ...item, definition: 'app: mysql' };
        return route.fulfill({ json: { code: 0, msg: null, data } });
      });
    });
    const main = page.getByRole('main');
    await main
      .getByRole('button', { name: operation === 'create' ? 'Create definition' : 'MySQL mysql', exact: true })
      .press('Enter');
    const field = main.getByRole('textbox', { name: 'Draft YAML', exact: true });
    await expect(field).toHaveAttribute('contenteditable', 'true');
    const before = await field.textContent();
    await field.press('Control+End');
    await page.keyboard.insertText(operation === 'create' ? 'app: mysql' : ' # draft');
    const edited = await field.textContent();
    expect(edited).not.toEqual(before);
    try {
      await main.getByRole('button', { name: 'Validate', exact: true }).press('Enter');
      await expect(field).toHaveAttribute('contenteditable', 'false');
      await expect(field).toHaveText(edited!);
    } finally {
      gate.release();
    }
    await expect(field).toHaveAttribute('contenteditable', 'true');
    await expect(field).toHaveText(edited!);
    await field.press('Control+z');
    await expect(field).toHaveText(before!);
    expect(sent).toEqual(['POST /api/monitor-definitions/v1/validate']);
  });
}
