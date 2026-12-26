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

import { installBackendContract } from './production-browser-support';
import { receiptScenario } from './visual-receipt-fixtures';
import { expect, test, type Page, type Route } from '@playwright/test';
import { inspectGeometry } from './visual-geometry';
import { expectReachable, rect, resize, responseGate, scrollPositions } from './visual-interactions';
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
  setup: { entrypoint?: string; launch?: { mode: string; target: string } };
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
        content: [
          'service=' + request.service.name,
          'entry=' + (request.setup.launch?.target ?? request.setup.entrypoint),
          'arch=' + request.platform,
          'token=' + marker
        ].join(' '),
        placeholders: ['authorizationToken']
      }
    ]
  };
}
function fields(page: Page) {
  const main = page.getByRole('main');
  const service = main.getByRole('textbox', { name: 'Service name' }).first();
  const file = main.getByRole('textbox', { name: 'Application entry file' });
  const next = main.getByRole('button', { name: 'Next', exact: true });
  const script = main.getByRole('textbox', { name: 'Startup script path' });
  const submit = main.getByRole('button', { name: /Generate guide/u });
  return { main, service, file, next, script, submit };
}

async function openForm(page: Page, render: (route: Route) => Promise<void>) {
  await openVisualPage(page, 'instrumentation-config', 'en-US', 'default', async () => {
    await page.route('**/api/instrumentation/intake-profiles', route =>
      route.fulfill({ json: { code: 0, data: profiles } })
    );
    await page.route('**/api/instrumentation/render', render);
  });
  const { main, service, file } = fields(page);
  await service.fill('checkout-one');
  await main.getByRole('radio', { name: 'Linux ARM64' }).check();
  await file.fill('orders.jar');
}
async function launcher(page: Page, name: string) {
  await page.locator('main .ant-select').first().click();
  await page.locator('.ant-select-item-option-content').filter({ hasText: name }).first().click();
}
async function destination(page: Page) {
  const { main, next, submit } = fields(page);
  await next.click();
  const manual = main.getByRole('button', { name: 'Use an existing token' });
  await expect(submit).toBeVisible();
  if (await manual.isVisible()) await manual.click();
  const input = main.locator('input[type=password]');
  if (await input.isVisible()) await input.fill(canary);
  await expect(submit).toBeEnabled();
  return submit;
}

async function checkPrivate(page: Page) {
  // Only boolean flags are returned to the runner, even on a failing check.
  const leaks = await page.evaluate(value => {
    const surfaces = {
      url: location.href,
      title: document.title,
      visible: document.body.innerText,
      local: JSON.stringify(Object.entries(localStorage)),
      session: JSON.stringify(Object.entries(sessionStorage)),
      history: JSON.stringify(history.state),
      attributes: Array.from(document.querySelectorAll('[title],[aria-label],[href]'), el =>
        ['title', 'aria-label', 'href'].map(name => el.getAttribute(name)).join(' ')
      ).join(' ')
    };
    return Object.entries(surfaces)
      .filter(([, text]) => text?.includes(value))
      .map(([name]) => name);
  }, canary);
  expect(leaks).toEqual([]);
}

test('D03 D05 invalid then corrected script keeps its scroll position above the enabled footer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 580 });
  await openForm(page, route => route.abort());
  const { script, main, next } = fields(page);
  await launcher(page, 'Existing startup script');
  await script.scrollIntoViewIfNeeded();
  await script.click();
  await script.fill('bin/start.sh');
  await settleVisualPage(page);
  const before = await scrollPositions(script);
  expect(Math.max(...before)).toBeGreaterThan(0);
  const top = (await rect(script)).y;
  await script.fill('../invalid path');
  await expect(script).toHaveAttribute('aria-invalid', 'true');
  await expect(next).toBeDisabled();
  const feedback = main.locator('.ant-form-item-explain-error').last();
  await expect(feedback).toBeVisible();
  await settleVisualPage(page);
  expect((await rect(feedback)).bottom).toBeLessThanOrEqual((await rect(next)).y);
  expect(Math.abs((await rect(script)).y - top)).toBeLessThanOrEqual(2);
  expect(await scrollPositions(script)).toEqual(before);
  await script.fill('bin/start.sh');
  await expect(next).toBeEnabled();
  await expect(feedback).toHaveCount(0);
  await settleVisualPage(page);
  expect(await scrollPositions(script)).toEqual(before);
  await script.press('Tab');
  const previous = main.getByRole('button', { name: 'Previous' });
  await expect(previous).toBeFocused();
  await expectReachable(previous);
  await page.keyboard.press('Tab');
  await expect(next).toBeFocused();
  await expectReachable(next);
});

test('F05 F08 G07 re-generating a Java guide replaces setup values and protects the token', async ({ page }) => {
  const gate = responseGate();
  const sent: RenderRequest[] = [];
  const leaked: boolean[] = [];
  await openForm(page, async route => {
    const request = route.request();
    leaked.push((request.postData() ?? '').includes(canary));
    const payload = request.postDataJSON() as RenderRequest;
    sent.push(payload);
    await gate.pending;
    await route.fulfill({ json: { code: 0, data: guide(payload) } });
  });
  const { main, service, file, script } = fields(page);
  await launcher(page, 'Existing startup script');
  await script.fill('bin/previous.sh');
  const submit = await destination(page);
  try {
    await submit.press('Enter');
    await expect.poll(() => sent.length).toBe(1);
    await expect(submit).toHaveClass(/ant-btn-loading/u);
    await expect(main.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await settleVisualPage(page);
    expect(sent).toHaveLength(1);
    await checkPrivate(page);
  } finally {
    gate.release();
  }
  const block = main.locator('[data-guide-block="send"]');
  await expect(block).toContainText('checkout-one');
  await expect(block).toContainText('bin/previous.sh');
  expect(sent[0].setup.entrypoint).toBeUndefined();
  await checkPrivate(page);
  await main.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(block).toHaveCount(0);
  await service.fill('checkout-two');
  await launcher(page, 'Try in this terminal');
  await expect(script).toHaveCount(0);
  await main.getByRole('radio', { name: 'Linux AMD64' }).check();
  await file.fill('billing.jar');
  await (await destination(page)).click();
  await expect(block).toContainText('checkout-two');
  await expect(block).toContainText('billing.jar');
  await expect(block).toContainText('linux_amd64');
  await expect(block).not.toContainText(/orders\.jar|checkout-one|previous\.sh|linux_arm64/u);
  expect(leaked).toEqual([false, false]);
  expect(sent.map(request => request.service.name)).toEqual(['checkout-one', 'checkout-two']);
  expect(JSON.stringify(sent[0]).includes('previous.sh')).toBe(true);
  expect(/orders\.jar|checkout-one|previous\.sh|linux_arm64/u.test(JSON.stringify(sent[1]))).toBe(false);
  await checkPrivate(page);
});

test('F05 G07 a failed render does not echo a synthetic marker on reflow and allows one retry', async ({ page }) => {
  const leaked: boolean[] = [];
  await openForm(page, async route => {
    const request = route.request();
    leaked.push((request.postData() ?? '').includes(canary));
    if (leaked.length === 1) {
      await route.fulfill({ status: 503, json: { code: 503, msg: canary, data: null } });
    } else {
      await route.fulfill({ json: { code: 0, data: guide(request.postDataJSON() as RenderRequest) } });
    }
  });
  const button = await destination(page);
  await button.click();
  await expect.poll(() => leaked.length).toBe(1);
  await expect(page.locator('main [role=alert],main .ant-alert-error').first()).toBeVisible();
  await checkPrivate(page);
  await resize(page, 390, 844);
  await checkPrivate(page);
  await resize(page, 1331);
  await expect(button).toBeEnabled();
  await button.press('Enter');
  await expect(page.locator('[data-guide-block="send"]')).toContainText('checkout-one');
  await checkPrivate(page);
  expect(leaked).toEqual([false, false]);
});

test('B03 measure after form help expands but report persistent clipping', async ({ page }) => {
  await openVisualPage(page, 'instrumentation-config', 'zh-CN');
  await page.evaluate(() => {
    const help = document.createElement('div');
    help.className = 'ant-form-item-explain';
    help.textContent = '示例 Help';
    help.style.cssText = 'position:fixed;top:0;left:0;overflow:hidden;height:28px;line-height:28px';
    document.body.append(help);
    help.animate([{ height: '8px' }, { height: '28px' }], { duration: 350, easing: 'steps(1, end)' });
    help.animate([{ color: 'black' }, { color: 'navy' }], { duration: 800, iterations: Infinity });
  });
  const clipped = async () =>
    (await inspectGeometry(page)).issues.filter(
      issue => issue.target === '示例 Help' && issue.rule === 'glyph-clipped'
    );
  await settleVisualPage(page);
  expect(await clipped()).toEqual([]);
  await page.getByText('示例 Help', { exact: true }).evaluate(el => (el.style.height = '12px'));
  await settleVisualPage(page);
  expect(await clipped()).toHaveLength(1);
});

for (const mode of ['register', 'review'] as const) {
  test('receipt catalog ' + mode + ' keeps one deployment and observation window', async ({ page }) => {
    const send = async (route: Route) =>
      route.fulfill({ json: { code: 0, data: guide(route.request().postDataJSON() as RenderRequest) } });
    await openForm(page, send);
    const { main } = fields(page);
    await main.getByRole('textbox', { name: 'Service environment', exact: true }).fill('staging');
    const calls = await receiptScenario(page, mode);
    await (await destination(page)).click();
    await expect(main.locator('[data-guide-block="send"]')).toContainText('checkout-one');
    const start = main.getByRole('button', { name: 'Start signal check', exact: true });
    await start.click();
    const action = main.getByRole('button', { name: 'Register observed services', exact: true });
    if (mode === 'review') {
      const review = main.getByRole('link', { name: 'Review catalog assignment' });
      await expect(review).toBeVisible();
      await expect(action).toHaveCount(0);
      await review.press('Enter');
      await expect(page.getByText('Manually detached', { exact: true })).toBeVisible();
      expect(calls).toEqual([]);
      return;
    }
    await action.press('Enter');
    const confirm = page.getByRole('dialog').getByRole('button', { name: 'Register selection (1)' });
    await expect(confirm).toBeEnabled();
    expect(calls).toEqual(['preview']);
    await confirm.press('Enter');
    const record = main.getByRole('link', { name: 'Open resource details' }).first();
    await expect(record).toHaveAttribute('href', /deployment=observed/u);
    const params = new URL((await record.getAttribute('href'))!, page.url()).searchParams;
    expect(params.get('serviceName')).toBe('checkout-one');
    expect(params.get('environment')).toBe('staging');
    expect(calls).toEqual(['preview', 'apply']);
    await checkPrivate(page);
  });
}

test('receipt catalog does not load or register deployments for a non-admin session', async ({ page }) => {
  await installBackendContract(page, { setupComplete: true, authenticated: false });
  const readSession = page.waitForResponse(response => new URL(response.url()).pathname === '/api/ui/session');
  await page.route(/\/api\/ui\/session(?:\/refresh)?(?:\?|$)/u, route =>
    route.fulfill({
      json: {
        code: 0,
        data: {
          authenticated: true,
          username: 'viewer',
          roles: ['user'],
          workspaceId: 'default',
          expiresAt: null
        }
      }
    })
  );
  const requests: string[] = [];
  await page.route('**/api/entities/services/observations/**', route => {
    requests.push(route.request().method());
    return route.abort();
  });
  await page.goto('/observability/integration');
  expect(await (await readSession).json()).toMatchObject({ data: { roles: ['user'] } });
  await expect(page).toHaveURL(/\/passport\/login(?:\?|$)/u);
  await expect(page.getByRole('button', { name: 'Register observed services' })).toHaveCount(0);
  expect(requests).toEqual([]);
});
