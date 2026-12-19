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

import { expect, test, type Page } from '@playwright/test';
import tokens from '../../src/shared/theme/visual-tokens.json' with { type: 'json' };
import { expectReachable, rect, responseGate, resize } from './visual-interactions';
import { openVisualPage, settleVisualPage } from './visual-page';

test.describe.configure({ mode: 'parallel' });
// All receipts and tokens below are synthetic. Never record a trace of token entry.
test.use({ trace: 'off', video: 'off', screenshot: 'off' });

const canary = 'synthetic-form-value-ui-check';
const marker = '${HERTZBEAT_TOKEN}';
const profile = {
  id: 'server-default',
  kind: 'server',
  availability: 'available',
  gateway: 'server',
  supportedTransports: ['http_protobuf'],
  endpoints: { http_protobuf: { url: 'https://example.test/otlp', security: 'tls' } },
  authentication: 'bearer_token',
  authorizationHeader: 'Authorization'
};
const profiles = { schemaVersion: 2, status: 'available', defaultProfileId: profile.id, profiles: [profile] };
type RenderRequest = {
  sourceKind: string;
  recipeId: string;
  platform: string;
  service: { name: string };
};

function guide(request: RenderRequest) {
  return {
    schemaVersion: 2,
    sourceKind: request.sourceKind,
    recipeId: request.recipeId,
    intakeProfile: profile,
    service: request.service,
    signals: { metrics: 'supported', logs: 'supported', traces: 'supported' },
    components: [],
    secretPlaceholders: { authorizationToken: { marker, kind: 'authorization_token' } },
    blocks: [
      {
        id: 'send',
        type: 'command',
        titleKey: 'instrumentation.v2.block.send_metrics',
        executionLocationKey: 'instrumentation.location.application_host',
        language: 'shell',
        content: ['service=' + request.service.name, 'arch=' + request.platform, 'token=' + marker].join(' '),
        placeholders: ['authorizationToken']
      }
    ]
  };
}

async function destination(page: Page) {
  const main = page.getByRole('main');
  const next = main.getByRole('button', { name: 'Next', exact: true });
  await next.click();
  await main
    .getByRole('button', { name: /HertzBeat Server/ })
    .first()
    .click();
  await next.click();
  const manual = main.getByRole('button', { name: 'Use an existing token' });
  if (await manual.isVisible()) await manual.click();
  const pass = main.locator('input[type=password]');
  await pass.fill(canary);
  await expect(next).toBeEnabled();
  return next;
}

for (const locale of ['zh-CN', 'en-US']) {
  test('horizontal progress hugs its steps before the configuration form in ' + locale, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVisualPage(page, 'instrumentation-config', locale);
    const rail = page.getByRole('complementary');
    const title = page.getByRole('main').getByRole('heading', { level: 3 });
    for (const [width, height] of [
      [390, 844],
      [767, 1024],
      [390, 690]
    ] as const) {
      await resize(page, width, height);
      const nav = await rect(rail);
      const steps = await rect(rail.locator('.ant-steps-horizontal'));
      const padding = tokens.length['space-3'];
      expect(Math.abs(steps.y - nav.y - padding)).toBeLessThanOrEqual(1);
      expect(Math.abs(nav.bottom - steps.bottom - padding)).toBeLessThanOrEqual(1);
      expect(Math.abs((await rect(title)).y - nav.bottom - tokens.length['space-4'])).toBeLessThanOrEqual(1);
    }
  });
}

for (const width of [1331, 390]) {
  test('validate, generate, edit and replace the Java guide at ' + width, async ({ page }) => {
    const gate = responseGate();
    const submitted: string[] = [];
    let exposed = false;
    await page.setViewportSize({ width, height: 844 });
    await openVisualPage(page, 'instrumentation-config', 'en-US', 'default', async () => {
      await page.route('**/api/instrumentation/intake-profiles', route =>
        route.fulfill({ json: { code: 0, data: profiles } })
      );
      await page.route('**/api/instrumentation/render', async route => {
        const request = route.request().postDataJSON() as RenderRequest;
        exposed ||= JSON.stringify(request).includes(canary);
        submitted.push(request.service.name);
        await gate.pending;
        await route.fulfill({ json: { code: 0, data: guide(request) } });
      });
    });
    const main = page.getByRole('main');
    const name = main.getByRole('textbox', { name: 'Service name', exact: true });
    const next = main.getByRole('button', { name: 'Next', exact: true });
    const platform = main.getByRole('combobox', { name: 'Platform' });
    const title = main.getByRole('heading', { level: 3 });
    const actions = main.locator('[data-hb-operational-form-actions]');
    await expect(next).toBeDisabled();
    await name.focus();
    await name.press('Tab');
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    const warning = main.getByRole('alert');
    await expect(warning).toBeVisible();
    await expect(name).toHaveAttribute('aria-describedby', String(await warning.getAttribute('id')));
    await resize(page, width, 844);
    const field = await rect(name);
    const label = await rect(name.locator('..'));
    expect(
      Math.abs(field.x - (await rect(main.getByRole('textbox', { name: 'Service environment' }))).x)
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(label.x - (await rect(title)).x)).toBeLessThanOrEqual(1);
    expect(Math.abs(label.x - (await rect(actions)).x)).toBeLessThanOrEqual(1);
    expect((await rect(warning)).y).toBeGreaterThanOrEqual(field.bottom - 1);
    expect((await rect(warning)).bottom).toBeLessThan((await rect(actions)).y);
    await name.fill('orders-one');
    await expect(warning).toBeHidden();
    await platform.focus();
    await platform.press('ArrowDown');
    await platform.press('ArrowDown');
    await platform.press('Enter');
    const render = await destination(page);
    try {
      await settleVisualPage(page);
      await render.scrollIntoViewIfNeeded();
      await expectReachable(render);
      await render.press('Enter');
      await expect.poll(() => submitted.length).toBe(1);
      await page.keyboard.press('Enter');
    } finally {
      gate.release();
    }
    const blocks = main.locator('code');
    await expect(blocks.filter({ hasText: 'orders-one' }).first()).toBeVisible();
    await main.getByRole('button', { name: 'Edit', exact: true }).click();
    await name.fill('orders-two');
    await (await destination(page)).click();
    await expect(blocks.filter({ hasText: 'orders-two' }).first()).toBeVisible();
    await expect(blocks.filter({ hasText: 'orders-one' })).toHaveCount(0);
    expect(submitted).toEqual(['orders-one', 'orders-two']);
    expect(exposed).toBe(false);
    expect(
      await page.evaluate(
        secret =>
          [
            location.href,
            document.title,
            JSON.stringify(localStorage),
            JSON.stringify(sessionStorage),
            JSON.stringify(history.state)
          ].some(v => v.includes(secret)),
        canary
      )
    ).toBe(false);
  });
}
