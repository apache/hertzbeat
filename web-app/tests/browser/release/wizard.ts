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

import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import type {
  DetectionResponse,
  RenderResponse,
  Signal
} from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import {
  api,
  button,
  capture,
  evidence,
  exchange,
  expect,
  input,
  label,
  login,
  origin,
  pathOf,
  responseData,
  test
} from './browser';
import { acknowledgeGuide, downloadGuideFile, guideSteps, matchBlock } from './guide-steps';
import { checkDestination, chooseSdkMode, configureSource, requestedSetup } from './wizard-inputs';
import { sourceTitles } from './sources';
import { checkWizardAccessibility } from '../telemetry-accessibility';
import { chooseSenderPlatform } from '../telemetry-platform';
import { localPort, platformName } from './sandbox';

const tokenApi = '/api/account/token';
export const signals: Signal[] = ['metrics', 'logs', 'traces'];
export const unitResets = ['TRACES', 'METRICS', 'LOGS']
  .map(signal => {
    const prefix = 'OTEL_EXPORTER_OTLP_' + signal + '_';
    return '\nUnsetEnvironment=' + prefix + 'ENDPOINT ' + prefix + 'PROTOCOL ' + prefix + 'HEADERS';
  })
  .join('');
export type { Signal, DetectionResponse };
export type Selection = {
  id: keyof typeof sourceTitles;
  recipe?: string;
  choice?: string | RegExp;
  supported: Signal[];
  instance?: string;
  badAddress?: boolean;
  grpcOnly?: boolean;
  anonymousCollector?: true;
  localExporter?: true;
  startScript?: true;
  sdkMode?: 'integrate' | 'script';
  preview?: Signal[];
};
export const selectedProfile = (s: Selection) => (s.anonymousCollector ? 'external-none' : 'server-direct');
export type Scope = { name: string; namespace: string; environment: string; serviceInstanceId: string };
export type Session = {
  page: Page;
  tag: string;
  service: Scope;
  token: string;
  recipe: string;
  blocks: Record<string, string>;
  reports: DetectionResponse[];
  selection: Selection;
};
export function sha256(input: string | Buffer) {
  return createHash('sha256').update(input).digest('hex');
}

export async function revoke(page: Page, name: string) {
  const tokens = () => api<{ name: string; id: number }[]>(page, tokenApi);
  const owned = (await tokens()).filter(r => r.name === name);
  expect(owned.length).toBeLessThanOrEqual(1);
  for (const row of owned) {
    expect(Number.isSafeInteger(row.id)).toBe(true);
    await api(page, tokenApi + '/' + row.id, 'DELETE');
  }
  expect((await tokens()).some(r => r.name === name)).toBe(false);
}

export async function selectRecipe(page: Page, selection: Pick<Selection, 'id' | 'choice'>, deployment = 'Host / VM') {
  const source = page.getByRole('button', { name: sourceTitles[selection.id], exact: true });
  await source.click();
  if (selection.id === 'quick_start') {
    await expect(page.getByRole('heading', { name: sourceTitles.quick_start, exact: true })).toBeVisible();
    await expect(page.getByText(/telemetrygen generates demo metrics, logs and traces/)).toBeVisible();
  }
  if (selection.choice && selection.id !== 'dotnet') {
    const option = button(page, selection.choice);
    await option.click();
    await expect(option).toHaveAttribute('aria-pressed', 'true');
  }
  if (selection.choice || selection.id === 'other_languages') {
    const environment = button(page, deployment);
    await environment.click();
    await expect(environment).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Continue').click();
  } else {
    await expect(button(page, 'Continue')).toHaveCount(0);
  }
  await expect(input(page, 'Service name')).toBeEditable();
  await expect(page.locator('.ant-steps-item').nth(1).locator('[aria-current="step"]')).toBeVisible();
}

export async function enterService(page: Page, service: Scope) {
  await input(page, 'Service name').fill(service.name);
  await input(page, 'Service environment').fill(service.environment);
  if (!(await input(page, 'Service namespace').isVisible())) await label(page, 'Additional service attributes').click();
  await input(page, 'Service namespace').fill(service.namespace);
  await input(page, 'Service instance ID (optional)').fill(service.serviceInstanceId);
}

async function choose(page: Page, selection: Selection, service: Scope) {
  await selectRecipe(page, selection);
  expect(await chooseSenderPlatform(page)).toBe('linux_' + platformName());
  await enterService(page, service);
  await configureSource(page, selection.id, service.name, selection.localExporter, selection.recipe, selection.sdkMode);
  if (selection.startScript) {
    await page.getByRole('radio', { name: 'Use my application' }).check();
    const entry = input(page, 'Application entry file');
    await expect(entry).toHaveValue('checkout.jar');
    await expect(entry).toHaveAccessibleDescription(/JAR.*script/);
  }
  await button(page, 'Next').click();
  if (selection.anonymousCollector) {
    const target = button(page, /^External OpenTelemetry Collector/);
    await target.click();
    await expect(target).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('aside code')).toHaveText('http://127.0.0.1:4318');
  }
  await expect(page.locator('.ant-steps-item').nth(2).locator('[aria-current="step"]')).toBeVisible();
  const destination = await checkDestination(page, selection, service.name);
  if (selection.anonymousCollector) {
    await expect(button(page, 'Create access token')).toHaveCount(0);
    await expect(button(page, 'Generate guide')).toBeEnabled();
  } else await expect(button(page, 'Create access token')).toBeEnabled();
  return destination;
}

export async function issue(page: Page, name: string) {
  await button(page, 'Create access token').click();
  const modal = page.getByRole('dialog');
  await input(modal, 'Token name').fill(name);
  await modal.locator('.ant-select').click();
  await label(page, '7 days').click();
  const issued = await exchange(page, 'POST', tokenApi + '/generate', () => button(page, 'Generate').click());
  const token = (await responseData<{ token: string }>(issued)).token;
  if (!/^[a-zA-Z0-9.~_-]{8,4096}$/.test(token)) throw new Error('Invalid token');
  await expect(button(page, 'Previous')).toBeDisabled();
  return token;
}

export async function copyBlocks(page: Page, guide: RenderResponse, token: string) {
  const blocks: Record<string, string> = {};
  const hashes: Record<string, string> = {};
  const sample = await page.locator('[data-guide-task="example"]').count();
  const expected = guide.blocks.filter(b => b.content);
  expect(expected.some(b => b.id.startsWith('example_'))).toBe(Boolean(sample));
  if (sample) await expect(page.locator('[data-guide-block^="start_script_"]')).toHaveCount(0);
  const files: Record<string, string> = {};
  const downloads: Record<string, string> = {};
  const phases: Record<string, string> = {};
  const protectedIds: string[] = [];
  await expect(page.locator('article [data-copy]')).toHaveCount(expected.length);
  for (const block of expected) {
    const template = block.content!;
    const article = page.locator(`[data-guide-block="${block.id}"]`);
    const info = await matchBlock(article, template, token);
    if (block.id === 'install_pecl') {
      await expect(article.locator('[data-guide-note="peclAccess"]')).toContainText(/PECL.*php\.ini.*HTTPS.*Composer/s);
    }
    if (info.file) files[block.id] = info.file;
    if (info.protectedBlock) protectedIds.push(block.id);
    phases[block.id] = await article.evaluate(node => node.closest('[data-phase]')!.getAttribute('data-phase')!);
    const copy = article.locator('[data-copy]');
    await copy.click();
    await expect(copy).toHaveText('Copied');
    const text = await page.evaluate(async () => {
      const clipboard = await navigator.clipboard.readText();
      await navigator.clipboard.writeText('');
      return clipboard;
    });
    if (!token) {
      checkAnonymousBlock(guide, block.id, block.language, template);
      expect(text === template, block.id).toBe(true);
    } else
      expect(!template.includes(token) && text === template.replaceAll('${HERTZBEAT_TOKEN}', token), block.id).toBe(
        true
      );
    hashes[block.id] = sha256(template);
    const download = info.protectedBlock || block.id === 'install_php_extension' ? null : info.file;
    const saved = await downloadGuideFile(article, download, text);
    if (saved) {
      downloads[block.id] = sha256(saved);
      blocks[block.id] = saved.toString('utf8');
    } else blocks[block.id] = text;
  }
  expect(Object.keys(hashes).length).toBeGreaterThan(0);
  return { blocks, hashes, files, downloads, phases, protectedIds };
}

function checkAnonymousBlock(guide: RenderResponse, id: string, language: string | undefined, template: string) {
  const clear = 'unset OTEL_EXPORTER_OTLP_HEADERS\n';
  const lookup = 'let headers = pairs("OTEL_EXPORTER_OTLP_HEADERS")';
  let rest = template;
  if (id === 'configure_exporter' && language === 'bash') {
    expect(template.startsWith(clear)).toBe(true);
    rest = template.slice(clear.length);
  } else if (guide.recipeId === 'swift_sdk' && id === 'sdk_example' && guide.blocks.some(b => b.id === 'sdk_call')) {
    expect(template).toContain(lookup);
    rest = template.replace(lookup, '');
  }
  expect(rest).not.toMatch(/HERTZBEAT_TOKEN|OTEL_EXPORTER_OTLP_HEADERS|Authorization/i);
}

function expectSignals(guide: RenderResponse, selection: Selection) {
  for (const signal of signals) {
    const status = selection.supported.includes(signal)
      ? 'supported'
      : selection.preview?.includes(signal)
        ? 'preview'
        : 'unsupported';
    expect(guide.signals[signal], signal).toBe(status);
  }
}

async function render(
  page: Page,
  service: Scope,
  tag: string,
  selection: Selection,
  token: string,
  destination: Awaited<ReturnType<typeof checkDestination>>
) {
  const response = await exchange(page, 'POST', '/api/instrumentation/render', () =>
    button(page, 'Generate guide').click()
  );
  if (token) {
    expect(response.request().postData()?.includes(token)).toBe(false);
    expect((await response.text()).includes(token)).toBe(false);
  }
  const guide = await responseData<RenderResponse>(response);
  const request = response.request().postDataJSON() as { platform: string; environment: string; setup: unknown };
  const setup = requestedSetup(
    selection.id,
    tag,
    selection.grpcOnly,
    selection.localExporter,
    selection.recipe,
    selection.sdkMode,
    selection.startScript
  );
  expect(request.setup).toEqual(setup);
  expect(request).toMatchObject({ platform: 'linux_' + platformName(), environment: 'vm' });
  expect(guide.recipeId).toBe(selection.recipe ?? selection.id);
  expect(guide.service).toEqual(service);
  const profile = selectedProfile(selection);
  expect(request).toMatchObject({ intakeProfileId: profile });
  expect(guide.intakeProfile.id).toBe(profile);
  expect(guide.intakeProfile.endpoints[destination.transport]?.url).toBe(destination.copied);
  if (selection.anonymousCollector)
    expect(guide.intakeProfile).toMatchObject({
      authentication: 'none',
      kind: 'external_otel_collector',
      endpoints: { http_protobuf: { url: 'http://127.0.0.1:4318' } }
    });
  expectSignals(guide, selection);
  const existing = selection.sdkMode === 'script' && Boolean(token);
  if (token && !existing) {
    await expect(button(page, 'Start over')).toBeDisabled();
    await expect(button(page, 'Start signal check')).toBeDisabled();
  }
  await expect(page.locator('.ant-steps-item').last().locator('[aria-current="step"]')).toBeVisible();
  const guidance = await guideSteps(page, guide, tag, selection.startScript);
  const { blocks, hashes, files, downloads, phases, protectedIds } = await copyBlocks(page, guide, token);
  const credential = existing ? 'existing' : await acknowledgeGuide(page, token, tag);
  await expect(button(page, 'Start over')).toBeEnabled();
  await expect(button(page, 'Start signal check')).toBeEnabled();
  await expect(page.locator('[data-received]')).toHaveCount(0);
  expect(Boolean(protectedIds.length)).toBe(Boolean(token));
  await expect(page.locator('body')).not.toContainText(
    'Guidance is available, but its localized description is not installed.'
  );
  if (token)
    expect(
      await page.evaluate(
        t => [location.href, JSON.stringify(sessionStorage), JSON.stringify(localStorage)].some(s => s.includes(t)),
        token
      )
    ).toBe(false);
  const versions = guide.components.map(c => [c.name, c.version]);
  evidence(tag + '-guide', {
    service,
    intakeProfileId: profile,
    recipe: guide.recipeId,
    platform: request.platform,
    versions,
    setup,
    signals: guide.signals,
    steps: { ...guidance, destination, credential, files, downloads, phases, protectedIds },
    hashes
  });
  await captureGuide(page, selection, tag);
  return guidance.checks ? { ...blocks, preflight: guidance.checks } : blocks;
}

async function captureGuide(page: Page, selection: Selection, tag: string) {
  await page.locator('[data-guide-preparation]').scrollIntoViewIfNeeded();
  await page.mouse.move(1, 1);
  await expect(page.locator('.ant-message-notice')).toHaveCount(0);
  if (selection.id === 'java' || selection.id === 'hertzbeat_file_logs') await checkWizardAccessibility(page);
  await capture(page, tag + '-guide', [page.locator('.ant-message, input, textarea, [role=dialog]')]);
}

export async function withGuide(
  page: Page,
  tag: string,
  selection: Selection,
  run: (session: Session) => Promise<void>
) {
  const suffix = tag.replace(/-project$/, '').slice(-5);
  const service = {
    name: tag,
    namespace: 'orders-' + suffix,
    environment: 'canary-' + suffix,
    serviceInstanceId: selection.instance ?? 'node-' + tag
  };
  if (selection.anonymousCollector || selection.sdkMode) await page.goto('/observability/integration');
  else if (selection.id === 'java' && selection.grpcOnly) {
    await login(page, '/dashboard');
    // The same release account may already have saved its dark theme preference.
    const theme = page.getByRole('switch', { name: /^Use (dark|light) theme$/ });
    if (!(await theme.isChecked())) await theme.click();
    await expect(theme).toBeChecked();
    await expect(theme).toHaveAccessibleName('Use light theme');
    await page.goto('/observability/integration');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await test.step('Read monochrome source and framework marks on the dark theme', async () => {
      const mark = (brand: string) => page.locator('img[data-brand="' + brand + '"]');
      await expect(mark('rust')).toBeVisible();
      await expect(mark('rust')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await capture(page, tag + '-dark-directory');
      await page.getByRole('button', { name: sourceTitles.python, exact: true }).click();
      for (const framework of ['django', 'flask']) {
        await expect(mark(framework)).toBeVisible();
        await expect(mark(framework)).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      }
      await capture(page, tag + '-dark-options');
      await button(page, 'Back').click();
    });
  } else await login(page, '/observability/integration');
  const endpoint = '/api/config/public-access';
  const config = await api<{ serverOtlpHttpEndpoint: string; serverOtlpGrpcEndpoint: string | null }>(page, endpoint);
  expect(config.serverOtlpHttpEndpoint).toBe(origin() + '/api/otlp');
  if (config.serverOtlpGrpcEndpoint || selection.grpcOnly)
    expect(config.serverOtlpGrpcEndpoint).toBe('http://127.0.0.1:' + localPort('GRPC'));
  await runGuide(page, tag, service, selection, run);
  if (!selection.badAddress) expect(await api(page, endpoint)).toEqual(config);
}

async function runGuide(
  page: Page,
  tag: string,
  service: Scope,
  selection: Selection,
  run: (s: Session) => Promise<void>
) {
  const destination = await test.step('Select the recipe, Linux host, destination and unique service', () =>
    choose(page, selection, service));
  try {
    const token = selection.anonymousCollector
      ? ''
      : await test.step('Issue a seven-day token with navigation locked until acknowledgement', () => issue(page, tag));
    const blocks =
      await test.step('Compare copied blocks with every rendered template and check credential isolation', () =>
        render(page, service, tag, selection, token, destination));
    const reports = listenForReceipts(page, service);
    await run({ page, tag, service, token, blocks, recipe: selection.recipe ?? selection.id, reports, selection });
  } finally {
    if (!selection.anonymousCollector)
      await test.step('Revoke just this run’s token and read the token list again', () => revoke(page, tag));
  }
}

export async function scriptGuide(s: Session): Promise<Session> {
  const { page, service, token } = s;
  const tag = s.tag + '-restart';
  const selection: Selection = { ...s.selection, sdkMode: 'script' };
  await button(page, 'Edit').click();
  await expect(input(page, 'Service name')).toHaveValue(service.name);
  await chooseSdkMode(page, selection.id, 'script');
  await capture(page, tag + '-parameters');
  await button(page, 'Next').click();
  const destination = await checkDestination(page, selection, tag);
  if (token) {
    await button(page, 'Use an existing token').click();
    await page.getByLabel('API token', { exact: true }).fill(token);
  } else await expect(button(page, 'Create access token')).toHaveCount(0);
  const blocks = await render(page, service, tag, selection, token, destination);
  expect(blocks.configure_exporter === s.blocks.configure_exporter).toBe(true);
  expect(blocks.send_launch).toBe('./bin/run-orders.sh');
  s.reports.splice(0);
  return { ...s, tag, selection, blocks };
}

export function listenForReceipts(page: Page, service: Scope) {
  const reports: DetectionResponse[] = [];
  page.on('response', r => {
    if (pathOf(r) === '/api/instrumentation/detect' && r.status() === 200) {
      void r
        .json()
        .then((j: { code: number; data: DetectionResponse }) => {
          if (j.code === 0 && j.data.context.service.name === service.name) reports.push(j.data);
        })
        .catch(() => undefined);
    }
  });
  return reports;
}

export async function startCheck(s: Session) {
  const old = s.reports.at(-1)?.context.startedAt ?? 0;
  const action = old ? 'New signal check' : s.selection.startScript ? 'Start two-minute check' : 'Start signal check';
  const response = await exchange(s.page, 'POST', '/api/instrumentation/detect', () => button(s.page, action).click());
  const request: unknown = response.request().postDataJSON();
  expect(request).not.toHaveProperty('startedAt');
  expect(request).not.toHaveProperty('setup');
  const d = await responseData<DetectionResponse>(response);
  expect(d.context.startedAt).toBeGreaterThan(old);
  expect(d.context.startedAt).toBe(d.detectedAt);
  await expect.poll(() => s.reports.at(-1)?.context.startedAt).toBe(d.context.startedAt);
  await expect(s.page.locator('[data-guide-traffic]')).toHaveAttribute('data-guide-traffic', /^(active|complete)$/);
  expect(d.context.windowEndAt - d.context.startedAt).toBe(120_000);
  expect(d.polling.deadlineAt).toBe(d.context.windowEndAt);
  expect(d.context.service).toEqual(s.service);
  expect(d.context.recipeId).toBe(s.recipe);
  expect(d.context.platform).toBe('linux_' + platformName());
  expect(d.context.intakeProfileId).toBe(selectedProfile(s.selection));
  return d;
}

async function checkDemoOrigin(s: Session, d: DetectionResponse) {
  const demo =
    s.selection.id === 'quick_start' ||
    s.selection.localExporter ||
    Object.hasOwn(s.blocks, 'sdk_run') ||
    (await s.page.locator('[data-guide-task="example"]').count()) > 0;
  if (demo) {
    await expect(s.page.getByRole('link', { name: /Browse services in this environment/ })).toHaveCount(0);
    await expect(s.page.locator('[data-received]')).toContainText('Demo data');
    if (d.polling.decision === 'complete') {
      await expect(s.page.locator('[data-guide-traffic]')).toContainText('Demo data received.');
      await expect(s.page.locator('[data-guide-traffic]')).toContainText(
        s.selection.localExporter ? 'your own metrics URL' : 'select its language or framework'
      );
    }
  } else {
    await expect(s.page.locator('[data-received]')).not.toContainText('Demo data');
    await expect(s.page.locator('[data-guide-traffic]')).not.toContainText('Demo data received.');
  }
}

export async function observe(s: Session, received: Signal[], after = 0) {
  const state = Object.fromEntries(
    signals.map(signal => [
      signal,
      received.includes(signal)
        ? 'received'
        : s.selection.supported.includes(signal) || s.selection.preview?.includes(signal)
          ? 'waiting'
          : 'unsupported'
    ])
  );
  await expect
    .poll(
      () => {
        const d = s.reports.at(-1);
        if (!d || d.detectedAt < after) return null;
        return Object.fromEntries(signals.map(signal => [signal, d.signals[signal].status]));
      },
      { timeout: 40_000, intervals: [300, 600, 1000] }
    )
    .toEqual(state);
  const d = s.reports.at(-1)!;
  expect(d.context.service).toEqual(s.service);
  expect(d.polling.decision === 'complete').toBe(!Object.values(state).includes('waiting'));
  const displayed = signals.filter(key => state[key] !== 'unsupported');
  await expect(s.page.locator('[data-signal-state]')).toHaveCount(3);
  for (const key of signals.filter(k => state[k] === 'unsupported')) {
    const row = s.page.locator('[data-signal-state="' + key + '"]');
    await expect(row).toContainText('Not collected here');
    await expect(row.getByRole('link')).toHaveCount(0);
  }
  const rows = s.page.locator('[data-check-result]');
  await expect(rows).toHaveCount(displayed.length);
  expect(await rows.evaluateAll(items => items.map(row => row.getAttribute('data-check-result')))).toEqual(displayed);
  await expect(s.page.getByRole('link', { name: 'Open in Explore' })).toHaveCount(received.length);
  await expect(rows.getByRole('button', { name: 'Open in Explore' })).toHaveCount(0);
  await expect(label(s.page, 'Received in window')).toHaveCount(received.length);
  if (d.polling.decision === 'complete')
    await expect(s.page.locator('[data-guide-traffic]')).toHaveAttribute('data-guide-traffic', 'complete');
  const missing = displayed.filter(key => !received.includes(key));
  await expect(s.page.locator('[data-next-signal]')).toHaveCount(missing.length);
  const pending = s.page.locator('[data-pending]');
  if (received.length && missing.length && d.polling.decision === 'continue_polling') {
    await expect(pending).toHaveAttribute('data-pending', missing.join(','));
    await expect(s.page.locator('[data-first-action]')).toHaveCount(0);
  }
  if (d.polling.decision === 'complete') {
    await expect(pending).toHaveCount(0);
    await expect(s.page.locator('[data-first-action]')).toHaveCount(0);
    await expect(button(s.page, 'Troubleshoot missing data')).toHaveCount(0);
  }
  const expected = signals.filter(key => received.includes(key)).join(',');
  await expect(s.page.locator('[data-received]')).toHaveAttribute('data-received', expected);
  await checkDemoOrigin(s, d);
  for (const signal of received) {
    const jump = s.page.locator(`[data-check-result="${signal}"]`).getByRole('link', { name: 'Open in Explore' });
    await expect(jump).toHaveAccessibleDescription(signal[0].toUpperCase() + signal.slice(1));
    const iso = new Date(d.signals[signal].lastReceivedAt!).toISOString();
    await expect(s.page.locator(`aside time[datetime="${iso}"]`).first()).toBeVisible();
  }
  return d;
}
