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

import type { Page } from '@playwright/test';
import type { GuideSetup, HybridSetup } from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { api, button, capture, exchange, expect, input, origin, responseData, test } from './browser';
import { localPort } from './sandbox';
import type { Selection } from './wizard';
import { chooseOption } from './choose-option';

const labels: Record<keyof HybridSetup, string> = {
  identity: 'Collector ID',
  managerHost: 'Manager host',
  managerPort: 'Manager port',
  collectorIp: 'Collector IPv4 (optional)',
  metricsUrl: 'Prometheus metrics URL',
  intervalSeconds: 'Collection interval (seconds)',
  timeoutSeconds: 'Scrape timeout (seconds)',
  logPath: 'Log file or pattern',
  requestUrl: 'Test request URL (optional)',
  pathProfile: 'Log path profile'
};

export function managedInputs(id: string, tag: string, localExporter = false): HybridSetup | undefined {
  if (
    ![
      'hertzbeat_hybrid_collector',
      'hertzbeat_prometheus',
      'hertzbeat_file_logs',
      'hertzbeat_host_metrics',
      'nginx'
    ].includes(id)
  )
    return undefined;
  const base = {
    identity: 'edge-' + tag,
    managerHost: '127.0.0.1',
    managerPort: localPort('MANAGER'),
    collectorIp: '127.0.0.1'
  };
  if (id === 'nginx') return { ...base, requestUrl: 'http://127.0.0.1:19503/' + tag + '-access' };
  if (id === 'hertzbeat_host_metrics') return { ...base, intervalSeconds: 10 };
  if (id === 'hertzbeat_prometheus')
    return {
      ...base,
      metricsUrl: localExporter ? 'http://127.0.0.1:19512/metrics' : 'http://127.0.0.1:19502/metrics',
      intervalSeconds: 10,
      timeoutSeconds: 3
    };
  if (id === 'hertzbeat_file_logs') return { ...base, logPath: '/var/log/' + tag + '/*.log', pathProfile: 'orders' };
  return base;
}

function entryFile(id: string) {
  switch (id) {
    case 'python':
      return 'app.py';
    case 'java':
      return 'checkout.jar';
    case 'php':
      return 'orders.php';
    case 'nodejs':
      return 'checkout.js';
    case 'dotnet':
      return 'Application.dll';
    default:
      return undefined;
  }
}

function applicationSetup(id: string, startScript: boolean): GuideSetup {
  const entrypoint = entryFile(id);
  if (!entrypoint) return {};
  if (id === 'python' || startScript) return { entrypoint };
  return { entrypoint, launch: { mode: 'sample' } };
}

export function requestedSetup(
  id: string,
  tag: string,
  grpc = false,
  localExporter = false,
  recipe?: string,
  sdkMode?: Selection['sdkMode'],
  startScript = false
): GuideSetup {
  const transport = grpc ? 'grpc' : 'http_protobuf';
  if (sdkMode) {
    const target = sdkMode === 'script' ? 'bin/run-orders.sh' : id === 'cpp' ? 'inventory-api' : undefined;
    return {
      transport,
      launch: { mode: sdkMode, ...(target ? { target } : {}) }
    };
  }
  if (recipe === 'python_django_zero_code') {
    return {
      transport,
      entrypoint: 'manage.py',
      djangoSettingsModule: 'checkout.settings'
    };
  }
  const hybrid = managedInputs(id, tag, localExporter);
  return {
    transport,
    ...(hybrid ? { hybrid } : {}),
    ...(localExporter ? { launch: { mode: 'sample' } } : {}),
    ...applicationSetup(id, startScript)
  };
}

async function invalid(page: Page, label: string, value: string) {
  const field = input(page, label);
  await field.fill(value);
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(button(page, 'Next')).toBeDisabled();
}

async function setEntrypoint(page: Page, id: string, entrypoint: string) {
  const label = 'Application entry file';
  await invalid(page, label, '../private/file');
  await input(page, label).fill(entrypoint);
  await expect(input(page, label)).toHaveValue(entrypoint);
  const example = page.getByRole('radio', { name: 'Run the example first' });
  if (id === 'python') {
    await expect(example).toHaveCount(0);
  } else {
    const route = input(page, 'Service endpoint (optional)');
    await route.fill('/orders/{id}');
    await example.check();
    await expect(route).toHaveCount(0);
    await expect(input(page, label)).toHaveCount(0);
    await expect(page.getByText(entrypoint, { exact: true })).toBeVisible();
    await page.getByRole('radio', { name: 'Use my application' }).check();
    await expect(input(page, label)).toHaveValue(entrypoint);
    await expect(route).toHaveValue('');
    await example.check();
  }
}

async function configureApplication(page: Page, id: string, entrypoint?: string, djangoSettingsModule?: string) {
  if (djangoSettingsModule) {
    await expect(input(page, 'Application entry file')).toHaveValue('manage.py');
    const label = 'Django settings module';
    await expect(button(page, 'Next')).toBeDisabled();
    await invalid(page, label, 'checkout/settings.py');
    await input(page, label).fill(djangoSettingsModule);
    await expect(input(page, label)).toHaveAttribute('aria-invalid', 'false');
  } else if (entrypoint) {
    await setEntrypoint(page, id, entrypoint);
  }
}

export async function chooseSdkMode(page: Page, id: string, mode: Selection['sdkMode']) {
  const project = page.getByRole('combobox', { name: 'Project', exact: true });
  const route = input(page, 'Service endpoint (optional)');
  await expect(project).toBeVisible();
  await expect(page.locator('[data-launch-mode="integrate"]')).toBeVisible();
  await expect(input(page, 'Service instance ID (optional)')).toBeVisible();
  await expect(route).toHaveCount(0);
  const target = 'CMake executable target';
  if (id === 'cpp') {
    await invalid(page, target, 'inventory;exit');
    await input(page, target).fill('inventory-api');
    await expect(input(page, target)).toHaveAttribute('aria-invalid', 'false');
  }
  if (mode === 'integrate') return;
  await chooseOption(page, project, mode === 'script' ? 'Existing startup script' : 'Try a standalone SDK example');
  await expect(page.locator('[data-launch-mode="' + (mode ?? 'sample') + '"]')).toBeVisible();
  await expect(input(page, target)).toHaveCount(0);
  await expect(route).toHaveCount(mode === 'script' ? 1 : 0);
  if (mode === 'script') {
    const field = 'Startup script path';
    await invalid(page, field, '../run-orders.sh');
    await input(page, field).fill('bin/run-orders.sh');
    await expect(input(page, field)).toHaveAttribute('aria-invalid', 'false');
  }
}

export async function configureSource(
  page: Page,
  id: string,
  tag: string,
  localExporter = false,
  recipe?: string,
  sdkMode?: Selection['sdkMode']
) {
  if (['cpp', 'elixir', 'rust', 'go', 'ruby', 'swift'].includes(id)) await chooseSdkMode(page, id, sdkMode);
  const { hybrid, entrypoint, djangoSettingsModule } = requestedSetup(id, tag, false, localExporter, recipe);
  if (hybrid) {
    await expect(button(page, 'Next')).toBeDisabled();
    if (hybrid.metricsUrl) await invalid(page, labels.metricsUrl, 'https://metrics.test/orders?private=value');
    if (hybrid.requestUrl) await invalid(page, labels.requestUrl, 'https://nginx.test/?private=value');
    if (hybrid.logPath) await invalid(page, labels.logPath, '/var/log/../private/*.log');
    const more = button(page, 'More collector options');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    for (const name of Object.keys(hybrid) as (keyof HybridSetup)[]) {
      const field = input(page, labels[name]);
      if (name === 'timeoutSeconds') await invalid(page, labels[name], '11');
      if (name === 'managerPort') await invalid(page, labels[name], '65536');
      if (localExporter && name === 'metricsUrl') await button(page, 'Try a local Python 3 sample').click();
      else await field.fill(String(hybrid[name]));
      await expect(field).toHaveValue(String(hybrid[name]));
      await expect(field).toHaveAttribute('aria-invalid', 'false');
    }
  }
  await configureApplication(page, id, entrypoint, djangoSettingsModule);
  await expect(button(page, 'Next')).toBeEnabled();
  await capture(page, tag + '-parameters');
}

async function chooseProtocol(page: Page, grpc = false) {
  const radio = page.getByRole('radio', { name: grpc ? 'OTLP gRPC' : 'OTLP HTTP/protobuf', exact: true });
  if (!(await page.getByRole('radio', { name: /^OTLP / }).count())) {
    await expect(page.getByRole('complementary', { name: 'Current intake' })).toContainText(
      grpc ? 'OTLP gRPC' : 'OTLP HTTP/protobuf'
    );
    return;
  }
  await radio.check();
  await expect(radio).toBeChecked();
}

const inactiveEndpoint = 'http://127.0.0.1:19599/api/otlp';

export async function restoreEndpoint(page: Page) {
  const path = '/api/config/public-access';
  const current = await api<{ serverOtlpHttpEndpoint: string }>(page, path);
  if (current.serverOtlpHttpEndpoint !== inactiveEndpoint) return;
  const restored = { ...current, serverOtlpHttpEndpoint: origin() + '/api/otlp' };
  await api(page, path, 'POST', restored);
  expect(await api(page, path)).toEqual(restored);
}

async function setUnavailableAddress(page: Page) {
  const path = '/api/config/public-access';
  const current = await api<{ serverOtlpHttpEndpoint: string }>(page, path);
  await button(page, 'Configure Server OTLP').click();
  const dialog = page.getByRole('dialog');
  await input(dialog, 'Server OTLP HTTP endpoint').fill(inactiveEndpoint);
  const saved = await exchange(page, 'POST', path, () => button(dialog, 'Save').click());
  await responseData(saved);
  const notice = page.getByText('Public access settings saved.', { exact: true });
  await expect(notice).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(await api(page, path)).toEqual({ ...current, serverOtlpHttpEndpoint: inactiveEndpoint });
  // A hovered notice pauses its countdown. Let it settle before changing the viewport or capturing animations.
  await page.mouse.move(1, 1);
  await expect(notice).toHaveCount(0);
}

function expectedEndpoint(s: Selection) {
  if (s.badAddress) return inactiveEndpoint;
  if (s.anonymousCollector) return 'http://127.0.0.1:4318';
  return s.grpcOnly ? 'http://127.0.0.1:' + localPort('GRPC') : origin() + '/api/otlp';
}

export async function checkDestination(page: Page, selection: Selection, tag: string) {
  if (selection.badAddress)
    await test.step('Confirm the saved unreachable address before testing delivery', () => setUnavailableAddress(page));
  return test.step('Refresh the selected route and copy its actual protocol endpoint', async () => {
    const kind = selection.anonymousCollector ? 'external_otel_collector' : 'server';
    const active = page.locator('button[aria-pressed="true"] [data-intake-route="' + kind + '"]');
    await expect(active).toBeVisible();
    const route = (await active.textContent())!.trim();
    expect(route).toMatch(/ → HertzBeat Server$/);
    const refreshed = await exchange(page, 'GET', '/api/instrumentation/intake-profiles', () =>
      button(page, 'Refresh').click()
    );
    await responseData(refreshed);
    await expect(active).toHaveText(route);
    await chooseProtocol(page, selection.grpcOnly);
    const transport = selection.grpcOnly ? ('grpc' as const) : ('http_protobuf' as const);
    const protocol = selection.grpcOnly ? 'OTLP gRPC' : 'OTLP HTTP/protobuf';
    const panel = page.getByRole('complementary', { name: 'Current intake' });
    const endpoint = expectedEndpoint(selection);
    await expect(panel.getByText(endpoint, { exact: true })).toBeVisible();
    await expect(active.locator('..')).toContainText('Configured');
    await expect(panel.locator('[data-delivery-pending]')).toHaveText('Send data in the next step to verify delivery.');
    const local = panel.locator('[data-local-endpoint]');
    await expect(local).toContainText(protocol);
    await expect(local).toContainText('same network namespace');
    await expect(panel.getByRole('button', { name: /^Copy OTLP/ })).toHaveCount(1);
    await expect(panel.locator('dd code')).toHaveText(endpoint);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    const copy = button(panel, 'Copy ' + protocol + ' endpoint');
    await copy.focus();
    await copy.press('Enter');
    await expect(panel.getByRole('status')).toHaveText('Endpoint copied.');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied === endpoint).toBe(true);
    await capture(page, tag + '-destination');
    await expect(button(page, 'Generate guide')).toBeVisible();
    await expect(active).toHaveText(route);
    await expect(page.getByText(endpoint, { exact: true })).toBeVisible();
    return { route, transport, endpoint, copied, refreshed: refreshed.ok() };
  });
}
