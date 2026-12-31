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

import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import type { RenderResponse, Signal } from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { button, capture, expect, test } from './browser';
import { platformName } from './sandbox';

const causes = ['producer', 'network', 'credentials', 'scope', 'storage'];
const toggle = (page: Page) => button(page, 'Troubleshoot missing data');

async function visibleText(locator: Locator) {
  await expect(locator).toBeVisible();
  const text = (await locator.innerText()).trim();
  expect(text.length).toBeGreaterThan(12);
  expect(text).not.toMatch(/instrumentation\.|\{\{[^}]*\}\}/);
  return text;
}

export async function troubleshoot(page: Page, missing: Signal[], tag: string, topic = 'producer') {
  const open = toggle(page);
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  await open.click();
  const panel = page.locator('[data-help-topic]');
  await expect(panel).toHaveAttribute('data-help-topic', 'producer');
  await expect(panel.locator('[data-source-check]')).toBeInViewport();
  const recipe = await page.locator('[data-instructions]').getAttribute('data-instructions');
  await expect(panel.locator('[data-source-check]')).toHaveAttribute('data-source-check', recipe!);
  const source = await visibleText(panel.locator('[data-source-check]'));
  const checked = await panel
    .locator('[data-check-signal]')
    .evaluateAll(rows => rows.map(row => row.getAttribute('data-check-signal')));
  expect(checked).toEqual(missing);
  const choices = panel.getByRole('radio');
  await expect(choices).toHaveCount(causes.length);
  const remedies: Record<string, string> = {};
  for (const [index, cause] of causes.entries()) {
    await choices.nth(index).check();
    await expect(choices.nth(index)).toBeChecked();
    await expect(panel).toHaveAttribute('data-help-topic', cause);
    const list = panel.locator('[data-remedy="' + cause + '"]');
    await expect(list.locator(':scope > li')).toHaveCount(
      cause === 'producer' ? 3 + missing.length : cause === 'scope' ? 3 : 2
    );
    if (cause === 'scope') {
      const current = await page.locator('[role="complementary"] dd').allTextContents();
      expect(current.length).toBeGreaterThan(0);
      await expect(list.locator('[data-check-scope] dd')).toHaveText(current);
    }
    remedies[cause] = await visibleText(list);
  }
  expect(new Set(Object.values(remedies)).size).toBe(causes.length);
  await choices.nth(causes.indexOf(topic)).check();
  await panel.locator('[data-remedy="' + topic + '"]').scrollIntoViewIfNeeded();
  await capture(page, tag);
  await open.click();
  await expect(panel).toHaveCount(0);
  return { source, missing, causes: Object.keys(remedies) };
}

async function packageAndReferences(root: Locator, key: string | null) {
  const bundle = root.locator('[data-collector-package]');
  const managed = ['hybrid', 'host', 'scrape', 'file', 'nginx'].includes(key ?? '');
  await expect(bundle).toHaveCount(managed ? 1 : 0);
  if (managed) {
    await expect(bundle).toBeVisible();
    await expect(bundle).toHaveText(`apache-hertzbeat-collector-2.0.0-bin-linux_${platformName()}.tar.gz`);
    await expect(root.locator('[data-guide-preparation] a:visible')).toHaveAttribute(
      'href',
      'https://hertzbeat.apache.org/docs/download/'
    );
  }
  for (const link of await root.locator('a').all()) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link).toHaveAttribute('href', /^https:\/\//);
  }
  return managed ? (await bundle.innerText()).trim() : null;
}

export async function copyChecks(page: Page, root: Locator, merging = false) {
  const preflight = root.locator('[data-preflight]');
  const checks = await visibleText(preflight.locator('pre code'));
  expect(checks).toContain('command -v netstat');
  expect(checks).toContain('java.specification.version');
  expect(checks).toContain('FAIL: Java 25+');
  for (const arch of ['amd64', 'arm64']) expect(checks).toContain('runtime/linux-' + arch + '/hertzbeat-otel-runtime');
  if (merging) {
    expect(checks).not.toMatch(/netstat -tln|COMMON_SECRET|CLUSTER_AUTH_ACTIVE_SECRET/);
  } else {
    expect(checks).toContain('1159 4317 4318 8888 13133');
    expect(checks).toContain('FAIL: COMMON_SECRET');
    expect(checks).toContain('FAIL: CLUSTER_AUTH_ACTIVE_SECRET');
  }
  await expect(preflight).toContainText('COMMON_SECRET');
  await expect(preflight).toContainText('CLUSTER_AUTH_ACTIVE_SECRET');
  expect(checks).not.toMatch(/chmod|chown|mkdir|sudo|touch/);
  if ((await root.getAttribute('data-instructions')) === 'nginx') {
    expect(checks).toContain("test -r '/var/log/nginx/access.log'");
    expect(checks.includes('command -v curl')).toBe(
      (await root.locator('[data-guide-block="send_nginx"]').count()) === 1
    );
  }
  await button(preflight, 'Copy checks').click();
  await expect(button(preflight, 'Copied')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(checks);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  return copied;
}

async function checkReadingLayout(root: Locator) {
  const layout = await root.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const rail = el.nextElementSibling?.getBoundingClientRect();
    const body = getComputedStyle(el);
    const size = (selector: string) => parseFloat(getComputedStyle(el.querySelector(selector)!).fontSize);
    return {
      body: parseFloat(body.fontSize),
      line: parseFloat(body.lineHeight),
      heading: size('h2'),
      step: size('h3'),
      width: rect.width,
      gap: rail ? rail.left - rect.right : 0,
      wide: window.innerWidth > 920
    };
  });
  expect(layout.heading).toBeGreaterThan(layout.step);
  expect(layout.step).toBeGreaterThan(layout.body);
  expect(layout.line).toBeGreaterThanOrEqual(layout.body * 1.6);
  if (layout.wide) {
    expect(layout.width).toBeLessThanOrEqual(790);
    expect(layout.gap).toBeGreaterThanOrEqual(24);
  }
}

async function checkReadingOrder(
  root: Locator,
  guide: RenderResponse,
  stages: (string | null)[],
  startScript: boolean
) {
  const sessions = guide.blocks.filter(
    block => block.type === 'environment' && block.language === 'bash' && block.content?.includes('export ')
  );
  const restart = guide.blocks.some(block => block.id === 'send_launch');
  const note = restart ? 'saveEnv' : stages.includes('project') ? 'integrateEnv' : 'session';
  await expect(root.locator('[data-guide-note="' + note + '"]')).toHaveCount(sessions.length);
  if (stages.includes('project')) await verifyProject(root);
  if (guide.recipeId === 'opentelemetry_telemetrygen') expect(stages).toEqual(['install', 'send']);
  else expect(stages).toContain('configure');
  if (guide.blocks.some(b => b.id === 'example_setup') && guide.recipeId === 'go_go_generic_sdk') {
    expect(stages).toEqual(['example', 'install', 'configure', 'send']);
    await expect(root.locator('[data-guide-task="example"]')).toHaveJSProperty('open', true);
    const init = root.locator('[data-guide-block="example_setup"]');
    await expect(init).toBeVisible();
    await expect(init.locator('code').last()).toContainText('go mod init');
    await expect(root.locator('[data-first-action]')).toHaveAttribute('data-first-action', 'example');
  }
  if (guide.recipeId.startsWith('java_')) {
    expect(stages).toEqual([...(startScript ? [] : ['example']), 'install', 'configure', 'send']);
    await expect(root.locator('[data-first-action]')).toHaveAttribute(
      'data-first-action',
      startScript ? 'application' : 'example'
    );
    await expect(root.locator('[data-optional="script"]')).toHaveCount(startScript ? 1 : 0);
  }
  if (guide.recipeId === 'hertzbeat_file_logs') expect(stages).toEqual(['configure', 'start', 'send']);
}

export async function verifyProject(root: Locator) {
  const project = root.locator('[data-guide-task="project"]');
  await expect(project).toBeVisible();
  await expect(project.locator('[data-download]')).toHaveCount(1);
  await expect(project.locator('[data-download]')).toBeVisible();
  await expect(project.locator('[data-code-preview]')).toHaveJSProperty('open', false);
  await expect(project.locator('[data-code-preview] pre')).toBeHidden();
  for (const step of await project.locator('[data-guide-block^="sdk_"]').all()) {
    const hint = step.locator('[data-guide-note^="project."]');
    await expect(hint).toBeVisible();
    await expect(hint).not.toHaveText(/instrumentation\.|^\s*$/);
  }
  await expect(
    root.locator('[data-optional="integrate"], [data-optional="example"], [data-guide-block="sdk_run"]')
  ).toHaveCount(0);
  await expect(root.locator('[data-first-action]')).toHaveAttribute('data-first-action', 'project');
  await expect(
    project.locator(
      '[data-guide-block="cpp_operation"], [data-guide-block="sdk_call"], [data-guide-block="go_operation"]'
    )
  ).toBeVisible();
}

export async function checkInstructions(page: Page, guide: RenderResponse, startScript = false) {
  const root = page.locator('[data-instructions]');
  const tasks = root.locator('[data-guide-task]');
  const stages = await tasks.evaluateAll(items => items.map(el => el.getAttribute('data-guide-task')));
  expect(stages.at(-1)).toBe('send');
  await checkReadingOrder(root, guide, stages, startScript);
  await checkReadingLayout(root);
  const links = root.getByRole('navigation').getByRole('button');
  await expect(links).toHaveCount(stages.length);
  for (let i = 0; i < stages.length; i++) {
    const link = links.nth(i);
    const target = tasks.nth(i);
    await link.click();
    await expect(target).toBeFocused();
    await expect(link).toHaveAttribute('aria-controls', (await target.getAttribute('id'))!);
  }
  for (const signal of ['metrics', 'logs', 'traces'] as const) {
    const row = page.locator('[data-signal-state="' + signal + '"]');
    await expect(row).toBeVisible();
    const capability = guide.signals[signal];
    await expect(row).toContainText(capability === 'unsupported' ? 'Not collected here' : 'Not checked yet');
    if (capability === 'preview') await expect(row).toContainText(/Preview/);
  }
  await expect(page.getByRole('link', { name: 'Open in Explore' })).toHaveCount(0);
  return stages;
}

export async function guideSteps(page: Page, guide: RenderResponse, tag: string, startScript = false) {
  const root = page.locator('[data-instructions]');
  const key = await root.getAttribute('data-instructions');
  const archive = await packageAndReferences(root, key);
  const navigation = await checkInstructions(page, guide, startScript);
  if (startScript) await scriptExample(page, tag);
  const checks = archive ? await copyChecks(page, root) : undefined;
  await expect(root.locator('[data-guide-traffic]')).toHaveAttribute('data-guide-traffic', 'start');
  const placeholder = page.locator('aside[tabindex="-1"]').getByRole('alert');
  await expect(placeholder).toHaveText(
    'Finish installing first. Start the two-minute check just before sending new data.'
  );
  const startHint = await visibleText(placeholder);
  const prepare = await visibleText(root.locator('[data-guide-preparation]'));
  const send = await visibleText(root.locator('[data-guide-traffic]'));
  if (guide.blocks.some(block => block.id === 'probe_http')) {
    for (const id of ['install_telemetrygen', 'probe_http', 'probe_grpc']) {
      await expect(root.locator(`[data-guide-block="${id}"]`)).toContainText(
        'Separate terminal in the receiver’s network namespace'
      );
    }
  }
  const optional = await checkDisclosures(root, guide, key, startScript);
  const missing = (['metrics', 'logs', 'traces'] as const).filter(signal => guide.signals[signal] !== 'unsupported');
  const help = await test.step('Follow the troubleshooting options for the selected source and signals', () =>
    troubleshoot(page, missing, tag + '-help'));
  await button(page, 'Go to signal check').click();
  await expect(page.locator('aside[tabindex="-1"]')).toBeFocused();
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    const call = button(page, 'Go to signal check');
    await call.scrollIntoViewIfNeeded();
    const snippet = page.locator('[data-guide-block] pre:visible').first();
    await expect(snippet).toHaveCSS('white-space', 'pre');
    await expect(snippet).toHaveCSS('overflow-x', 'auto');
    await expect(snippet).toHaveAttribute('tabindex', '0');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await capture(page, tag + '-mobile');
    await call.click();
    await expect(page.locator('aside[tabindex="-1"]')).toBeFocused();
    if (await button(page, 'I saved this token').count()) {
      const shortcut = button(page, 'Save the token before checking signals');
      await expect(shortcut).toBeVisible();
      await shortcut.click();
      await expect(page.locator('aside[tabindex="-1"]')).toBeFocused();
      await expect(button(page, 'I saved this token')).toBeInViewport();
      await expect(button(page, 'Copy token')).toBeInViewport();
    }
    await expect(button(page, 'Start signal check')).toBeInViewport();
    await capture(page, tag + '-mobile-check');
  } finally {
    await page.setViewportSize(desktop);
  }
  return { key, startHint, prepare, send, help, optional, archive, navigation, checks };
}

async function scriptExample(page: Page, tag: string) {
  const wrapper = page.locator('[data-optional="script"]');
  const command = wrapper.locator('[data-guide-block="start_script_command"]');
  const saved = wrapper.locator('[data-guide-block="start_script_persistent"]');
  const direct = page.locator('[data-guide-block="start_start_command"]');
  await expect(wrapper).toHaveJSProperty('open', false);
  await expect(command).toBeHidden();
  await expect(direct).toBeVisible();
  await expect(button(page, 'Start two-minute check')).toHaveCount(0);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await wrapper.locator('summary').press('Enter');
    await expect(command).toBeVisible();
    await expect(command.locator('[data-copy]')).toBeEnabled();
    await expect(saved.locator('[data-copy]')).toBeEnabled();
    await expect(saved.locator('[data-download]')).toHaveCount(0);
    await expect(saved.locator('code')).toContainText('$HOME/.config/hertzbeat/' + tag);
    await expect(saved.locator('code')).toContainText('. "$otel_dir/otel.env"');
    await expect(saved.locator('code')).not.toContainText('Authorization');
    await expect(saved.locator('[data-guide-note="scriptSave"]')).toContainText(/700.*600/);
    await expect(wrapper).toContainText('systemd');
    await expect(command.locator('[data-download]')).toHaveCount(0);
    await expect(command.locator('code')).toHaveText(/JAVA_TOOL_OPTIONS=.*-javaagent:.*\.\/start\.sh$/);
    await expect(direct.locator('code')).toHaveText('java -javaagent:./opentelemetry-javaagent.jar -jar checkout.jar');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await wrapper.scrollIntoViewIfNeeded();
    await capture(page, tag + '-script-' + width);
    await wrapper.locator('summary').press('Space');
    await expect(command).toBeHidden();
  }
}

export async function matchBlock(article: Locator, template: string, token: string) {
  const code = article.locator('pre code');
  const preview = article.locator('[data-code-preview]');
  if (await preview.count()) {
    await expect(preview).toHaveJSProperty('open', false);
    await expect(code).toBeHidden();
    await preview.locator('summary').press('Enter');
    await expect(preview).toHaveJSProperty('open', true);
  }
  const marker = '${HERTZBEAT_TOKEN}';
  const protectedBlock = template.includes(marker);
  const masked = template.replaceAll(marker, '••••••••');
  await expect(code).toBeVisible();
  expect((await code.textContent()) === masked).toBe(true);
  if (template.startsWith('/*\n * Licensed to the Apache') || template.startsWith('# Licensed to the Apache')) {
    const notice = button(article, 'Apache-2.0 notice');
    await expect(notice).toHaveAttribute('aria-expanded', 'false');
    const preview = await code.innerText();
    expect(preview.trim().length > 0 && !preview.includes('Licensed to the Apache')).toBe(true);
    await notice.press('Enter');
    await expect(notice).toHaveAttribute('aria-expanded', 'true');
    expect((await code.innerText()).includes('Licensed to the Apache')).toBe(true);
    await notice.press('Space');
    await expect(notice).toHaveAttribute('aria-expanded', 'false');
  }
  if (protectedBlock) {
    expect(Boolean(token)).toBe(true);
    await button(article, 'Show token').click();
    expect((await code.textContent()) === template.replaceAll(marker, token)).toBe(true);
    await button(article, 'Hide token').click();
    expect((await code.textContent()) === masked).toBe(true);
  } else {
    await expect(button(article, 'Show token')).toHaveCount(0);
  }
  const file = article.locator('[data-save-as]');
  return { protectedBlock, file: (await file.count()) ? (await file.innerText()).trim() : null };
}

export async function downloadGuideFile(article: Locator, destination: string | null, text: string) {
  const action = article.locator('[data-download]');
  if (!destination) {
    await expect(action).toHaveCount(0);
    return undefined;
  }
  await expect(action).toHaveAccessibleName('Download file');
  const pending = article.page().waitForEvent('download');
  await action.click();
  const file = await pending;
  try {
    expect(file.suggestedFilename()).toBe(destination.split('/').at(-1));
    const actual = await readFile(await file.path());
    expect(actual.equals(Buffer.from(text, 'utf8'))).toBe(true);
    return actual;
  } finally {
    await file.delete();
  }
}

export async function acknowledgeGuide(page: Page, token: string, tag: string) {
  const rail = page.locator('aside[tabindex="-1"]');
  const confirm = button(rail, 'I saved this token');
  const copy = button(rail, 'Copy token');
  if (!token) {
    await expect(confirm).toHaveCount(0);
    await expect(copy).toHaveCount(0);
    return 'anonymous';
  }
  return test.step('Save the new token beside the disabled check and return to the keyboard action', async () => {
    await button(page, 'Go to signal check').click();
    await expect(button(rail, 'Start signal check')).toBeDisabled();
    await expect(confirm).toBeInViewport();
    await expect(copy).toBeInViewport();
    await capture(page, tag + '-confirm');
    await copy.click();
    await expect.poll(async () => (await page.evaluate(() => navigator.clipboard.readText())) === token).toBe(true);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await confirm.click();
    await expect(rail).toBeFocused();
    await expect(copy).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(button(rail, 'Start signal check')).toBeFocused();
    return 'confirmed';
  });
}

async function checkDisclosures(root: Locator, guide: RenderResponse, key: string | null, startScript: boolean) {
  const optional: string[] = [];
  for (const section of await root.locator('details[data-optional]').all()) {
    const label = await section.getAttribute('data-optional');
    const selected =
      label === 'example' &&
      !startScript &&
      ['java', 'spring', 'node', 'express', 'php', 'laravel', 'dotnet', 'go'].includes(key ?? '');
    await expect(section).toHaveJSProperty('open', selected);
    await section.locator('summary').click();
    await expect(section).toHaveJSProperty('open', !selected);
    if (selected) await section.locator('summary').click();
    await expect(section).toHaveJSProperty('open', true);
    optional.push(label!);
    if (label === 'versions') {
      for (const component of guide.components) await expect(section).toContainText(component.name);
      await section.locator('summary').click();
    }
  }
  return optional;
}
