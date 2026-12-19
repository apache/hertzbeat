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
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';

import { chooseOption } from './release/choose-option';
import { expectedTelemetrygen, installTelemetrygen } from './telemetry-command';
import { checkWizardAccessibility } from './telemetry-accessibility';
import { chooseSenderPlatform, senderArchitecture } from './telemetry-platform';

const configPath = '/api/config/public-access';
const tokenPath = '/api/account/token';
const signals = ['metrics', 'logs', 'traces'] as const;
type Signal = (typeof signals)[number];
type Config = {
  publicBaseUrl: string | null;
  serverOtlpHttpEndpoint: string | null;
  serverOtlpGrpcEndpoint: string | null;
};
type Token = { name: string; id: number };
type Scope = { serviceName: string } & (
  | { serviceNamespace: string; environment: string; instance: string }
  | { serviceNamespace?: never; environment?: never; instance?: never }
);

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} for the disposable server test.`);
  return value;
}

async function call<T>(admin: APIRequestContext, path: string, method = 'GET', data?: Config): Promise<T> {
  const response = await admin.fetch(path, {
    method,
    data,
    maxRedirects: 0,
    timeout: 5_000
  });
  expect(response.status()).toBe(200);
  const result = (await response.json()) as { code: number; data: T };
  expect(result.code).toBe(0);
  return result.data;
}

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function start(page: Page, baseURL: string, scope: Scope) {
  await page.goto('/observability/integration');
  const login = page.locator('input[autocomplete="username"]');
  await expect(login).toBeVisible();
  expect(new URL(page.url()).origin).toBe(baseURL);
  await login.fill(required('HB_TELEMETRY_TEST_USER'));
  await page.locator('input[autocomplete="current-password"]').fill(required('HB_TELEMETRY_TEST_PASSWORD'));
  await page.locator('button[type=submit]').click();
  const quickStart = page.getByRole('button', { name: 'Quick start (demo data)', exact: true });
  const confirmDefault = button(page, 'Continue anyway');
  await expect(quickStart.or(confirmDefault).first()).toBeVisible();
  if (await confirmDefault.isVisible()) await confirmDefault.click();
  await expect(quickStart).toBeVisible();
  if (!scope.serviceNamespace) await checkWizardAccessibility(page);
  await quickStart.click();
  await expect(page.getByText(/telemetrygen generates demo metrics/)).toBeVisible();
  await expect(button(page, 'Continue')).toHaveCount(0);
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await field('Service name').fill(scope.serviceName);
  await field('Service environment').fill(scope.environment ?? '');
  await expect(button(page, 'Next')).toBeDisabled();
  expect(await chooseSenderPlatform(page)).toBe('linux_' + senderArchitecture());
  if (scope.serviceNamespace) {
    await page.getByText('Additional service attributes', { exact: true }).click();
    await field('Service namespace').fill(scope.serviceNamespace);
    await field('Service instance ID (optional)').fill(scope.instance);
    await expect(field('Service endpoint (optional)')).toHaveCount(0);
  }
  await button(page, 'Next').click();
  await expect(button(page, 'Configure Server OTLP')).toBeVisible();
  if (!scope.serviceNamespace) await checkWizardAccessibility(page);
}

async function publish(page: Page, endpoint: string, publicBaseUrl: string | null) {
  const setup = button(page, 'Configure Server OTLP');
  await setup.press('Enter');
  const dialog = page.getByRole('dialog');
  const http = dialog.getByRole('textbox', { name: 'Server OTLP HTTP endpoint' });
  await http.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(setup).toBeFocused();
  await page.keyboard.press('Enter');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await http.fill(endpoint + '/v1/metrics');
  await expect(save).toBeDisabled();
  await http.clear();
  const suggestion = button(page, 'Use suggested address');
  if (publicBaseUrl) {
    await suggestion.click();
  } else {
    await expect(suggestion).toHaveCount(0);
    await expect(http).not.toHaveAttribute('placeholder', /.+/);
    await http.fill(endpoint);
  }
  await expect(http).toHaveValue(endpoint);
  const grpc = dialog.getByRole('textbox', { name: 'Server OTLP gRPC endpoint' });
  await grpc.fill(endpoint);
  await expect(save).toBeDisabled();
  await grpc.clear();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(endpoint, { exact: true })).toBeVisible();
}

async function issue(page: Page, name: string) {
  await button(page, 'Create access token').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Token name' }).fill(name);
  await dialog.getByRole('combobox').press('ArrowDown');
  await page.getByText('7 days', { exact: true }).click();
  const issued = page.waitForResponse(
    r => r.request().method() === 'POST' && new URL(r.url()).pathname === tokenPath + '/generate'
  );
  await button(page, 'Generate').click();
  const receipt = (await (await issued).json()) as { data?: { token?: unknown } };
  const token = receipt.data?.token;
  if (typeof token !== 'string' || token.length < 8) throw new Error('Missing OTLP token');
  await expect(button(page, 'Previous')).toBeDisabled();
  const rendered = page.waitForResponse(r => new URL(r.url()).pathname === '/api/instrumentation/render');
  await button(page, 'Generate guide').click();
  const response = await rendered;
  expect(response.request().postData()?.includes(token)).toBe(false);
  const requested = response.request().postDataJSON() as { platform?: string };
  expect(requested.platform).toBe('linux_' + senderArchitecture());
  expect((await response.text()).includes(token)).toBe(false);
  await expect(button(page, 'Start over')).toBeDisabled();
  return token;
}

async function copyGuideBlock(page: Page, id: string) {
  const block = page.locator(`article[data-guide-block="${id}"]`);
  const copy = block.locator('[data-copy]');
  await expect(copy).toHaveAccessibleName('Copy');
  await copy.click();
  await expect(copy).toHaveAccessibleName('Copied');
  return page.evaluate(async () => {
    const command = await navigator.clipboard.readText();
    await navigator.clipboard.writeText('');
    return command;
  });
}

async function copyAndSend(page: Page, signal: Signal, scope: Scope, token: string, sender: string) {
  const copied = await copyGuideBlock(page, 'send_' + signal);
  const authority = new URL(page.url()).host;
  const values = [
    signal,
    '--otlp-http',
    '--otlp-http-url-path',
    `/api/otlp/v1/${signal}`,
    '--otlp-insecure',
    '--otlp-endpoint',
    authority,
    '--otlp-header',
    `Authorization="Bearer ${token}"`,
    '--service',
    scope.serviceName,
    ...(scope.serviceNamespace
      ? [
          '--otlp-attributes',
          `service.namespace="${scope.serviceNamespace}"`,
          '--otlp-attributes',
          `deployment.environment.name="${scope.environment}"`,
          '--otlp-attributes',
          `service.instance.id="${scope.instance}"`
        ]
      : []),
    '--' + signal,
    '1',
    ...(signal === 'metrics' ? ['--otlp-metric-name', 'gen'] : [])
  ];
  if (copied !== expectedTelemetrygen(signal, values)) throw new Error('Copied a different command');
  const result = spawnSync('/bin/bash', ['-e'], {
    cwd: sender,
    env: { NO_PROXY: '*', GOMAXPROCS: '2' },
    input: copied,
    encoding: 'utf8',
    timeout: 12_000
  });
  expect(result.status === 0 && result.stdout.trim() === 'telemetrygen: success').toBe(true);
}

async function inspect(page: Page, signal: Signal, scope: Scope) {
  const link = page.getByRole('link', { name: 'Open in Explore' }).nth(signals.indexOf(signal));
  if (signal === 'metrics') {
    await expect
      .poll(async () => new URL((await link.getAttribute('href'))!, page.url()).searchParams.getAll('query'))
      .toEqual(['gen']);
  }
  const href = new URL((await link.getAttribute('href'))!, page.url());
  expect(href.pathname).toBe('/explore');
  expect(href.hash).toBe('#onboarding-demo');
  expect(href.searchParams.get('intakeProfileId')).toBe('server-direct');
  expect(href.searchParams.has('endpoint')).toBe(false);
  if (!scope.serviceNamespace) {
    for (const attribute of ['serviceNamespace', 'environment', 'instance'])
      expect(href.searchParams.has(attribute)).toBe(false);
  }
  for (const [name, value] of Object.entries({ ...scope, signal })) expect(href.searchParams.get(name)).toBe(value);
  expect(Number(href.searchParams.get('end'))).toBeGreaterThan(Number(href.searchParams.get('start')));
  const popup = page.context().waitForEvent('page');
  await link.click();
  const tab = await popup;
  await expect(tab).toHaveURL(href.toString());
  expect(await tab.evaluate(() => window.opener === null)).toBe(true);
  if (signal === 'metrics') {
    await chooseOption(tab, tab.getByRole('combobox', { name: 'Display', exact: true }), 'Table');
    await expect(tab.getByText('#1 gen', { exact: true })).toBeVisible();
    await expect(tab.getByText('0', { exact: true }).first()).toBeVisible();
  } else {
    await expect(tab.getByText(signal === 'logs' ? 'the message' : 'lets-go', { exact: true }).first()).toBeVisible();
  }
  await expect(tab.locator('body')).toContainText(scope.serviceName);
  await tab.close();
  await page.bringToFront();
  await expect(button(page, 'New signal check')).toBeVisible();
}

async function revoke(admin: APIRequestContext, name: string) {
  const tokens = () => call<Token[]>(admin, tokenPath);
  for (const row of (await tokens()).filter(t => t.name === name)) {
    if (!Number.isSafeInteger(row.id)) throw new Error('Unexpected test token identifier');
    await call(admin, tokenPath + '/' + row.id, 'DELETE');
  }
  expect((await tokens()).some(t => t.name === name)).toBe(false);
}

async function restore(admin: APIRequestContext, original: Config, endpoint: string) {
  if (original.serverOtlpHttpEndpoint !== null) return;
  const now = await call<Config>(admin, configPath);
  if (now.serverOtlpHttpEndpoint === endpoint) {
    expect(now).toEqual({ ...original, serverOtlpHttpEndpoint: endpoint });
    await call(admin, configPath, 'POST', original);
  }
  expect(await call(admin, configPath)).toEqual(original);
}

// The API fixture can still reclaim the one-time token if the browser is closed or the test times out.
const test = base.extend<{ scoped: boolean; intake: { scope: Scope; sender: string; tools: string } }>({
  scoped: [true, { option: true }],
  intake: async ({ page, baseURL, playwright, scoped }, runTest) => {
    if (!baseURL || process.env.HB_TELEMETRY_DISPOSABLE !== '1')
      throw new Error('Set HB_TELEMETRY_DISPOSABLE=1 and HB_TELEMETRY_TEST_PORT for an isolated loopback server.');
    const tools = required('HB_TELEMETRY_TOOLS');
    if (!isAbsolute(tools) || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL))
      throw new Error('Local installer caches and a disposable server are required');
    const serviceName = 'wizard-' + randomUUID();
    const scope: Scope = scoped
      ? {
          serviceName,
          serviceNamespace: 'shop',
          environment: 'staging',
          instance: 'worker-1'
        }
      : { serviceName };
    await test.step('Identify a unique service', () => start(page, baseURL, scope));
    const cookies = await page.context().cookies(baseURL + '/api/');
    const csrf = cookies.find(c => c.name === 'hb_ui_csrf');
    const admin = await playwright.request.newContext({
      baseURL,
      storageState: { cookies, origins: [] },
      extraHTTPHeaders: {
        Origin: baseURL,
        'X-HertzBeat-CSRF': decodeURIComponent(csrf?.value ?? ''),
        Accept: 'application/json'
      }
    });
    try {
      const original = await call<Config>(admin, configPath);
      const endpoint = baseURL + '/api/otlp';
      expect([null, baseURL]).toContain(original.publicBaseUrl);
      expect(original.serverOtlpGrpcEndpoint).toBeNull();
      expect([null, endpoint]).toContain(original.serverOtlpHttpEndpoint);
      try {
        if (!original.serverOtlpHttpEndpoint) {
          await test.step('Publish a direct OTLP HTTP endpoint', () => publish(page, endpoint, original.publicBaseUrl));
          expect(await call(admin, configPath)).toEqual({ ...original, serverOtlpHttpEndpoint: endpoint });
        } else await page.getByRole('button', { name: /^HertzBeat Server/ }).click();
        const sender = mkdtempSync(join(tmpdir(), 'hb-telemetry-'));
        try {
          await runTest({ scope, sender, tools });
        } finally {
          rmSync(sender, { recursive: true, force: true });
        }
      } finally {
        try {
          await revoke(admin, scope.serviceName);
        } finally {
          await restore(admin, original, endpoint);
        }
      }
    } finally {
      await admin.dispose();
    }
  }
});

for (const scoped of [false, true]) {
  test.describe(scoped ? 'All service attributes' : 'Required service name only', () => {
    test.use({ scoped });
    test('publish a direct intake, send telemetry and inspect all three signals', async ({ page, intake }) => {
      const { scope, sender, tools } = intake;
      const token = await test.step('Generate a temporary OTLP token', () => issue(page, scope.serviceName));
      await test.step('Install the sender from the guide in a new directory', async () => {
        const program = await copyGuideBlock(page, 'install_telemetrygen');
        expect(installTelemetrygen(sender, tools, program).go).toBe('go1.27.5');
      });
      const links = page.getByRole('link', { name: 'Open in Explore' });
      const acknowledge = button(page, 'I saved this token');
      await expect(button(page, 'Start signal check')).toBeDisabled();
      await acknowledge.click();
      const first = page.waitForResponse(r => new URL(r.url()).pathname === '/api/instrumentation/detect');
      await button(page, 'Start signal check').click();
      const receipt = (await (await first).json()) as { data: { context: { platform: string } } };
      expect(receipt.data.context.platform).toBe('linux_' + senderArchitecture());
      await expect(links).toHaveCount(0);
      const received = page.getByText('Received in window', { exact: true });
      for (const [index, signal] of signals.entries()) {
        await test.step('Send ' + signal + ' on the verified command line', async () => {
          await copyAndSend(page, signal, scope, token, sender);
          if (!scoped) return;
          await expect(received).toHaveCount(index + 1, { timeout: 25_000 });
          await expect(links).toHaveCount(index + 1);
          await expect(links.nth(index)).toHaveAttribute('href', new RegExp('[?&]signal=' + signal + '(?:&|$)'));
        });
      }
      if (!scoped) await expect(received).toHaveCount(3, { timeout: 38_000 });
      await expect(links).toHaveCount(3);
      if (!scoped) await checkWizardAccessibility(page);
      for (const signal of signals) await test.step('Open ' + signal, () => inspect(page, signal, scope));
      await test.step('A fresh check discards the previous receipt', async () => {
        const previous = new URL((await links.first().getAttribute('href'))!, page.url());
        const next = page.waitForResponse(r => new URL(r.url()).pathname === '/api/instrumentation/detect');
        await button(page, 'New signal check').click();
        const response = await next;
        expect(response.status()).toBe(200);
        const { data } = (await response.json()) as {
          data: { context: { startedAt: number; platform: string }; signals: Record<Signal, { status: string }> };
        };
        expect(data.context.startedAt).toBeGreaterThan(Number(previous.searchParams.get('end')));
        expect(data.context.platform).toBe(receipt.data.context.platform);
        expect(signals.map(signal => data.signals[signal].status)).toEqual(['waiting', 'waiting', 'waiting']);
        await expect(received).toHaveCount(0);
        await expect(links).toHaveCount(0);
      });
      test.info().annotations.push({ type: 'sender-platform', description: receipt.data.context.platform });
      expect(
        await page.evaluate(
          t => [location.href, JSON.stringify(sessionStorage), JSON.stringify(localStorage)].some(v => v.includes(t)),
          token
        )
      ).toBe(false);
    });
  });
}
