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
import type { Recipe, RenderResponse } from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { chooseSenderPlatform } from '../telemetry-platform';
import { button, capture, evidence, exchange, expect, responseData, test } from './browser';
import { checkInstructions } from './guide-steps';
import { checkSourceChanges } from './source-changes';
import { apps, type sourceTitles } from './sources';
import { copyBlocks, enterService, issue, revoke, selectRecipe, type Scope } from './wizard';
import { configureSource, requestedSetup } from './wizard-inputs';

type Source = { id: keyof typeof sourceTitles; recipeIds: string[] };

function templateFile(id: string) {
  if (id === 'go_ebpf_preview') return '/opt/shop/bin/checkout';
  if (id === 'python_django_zero_code') return 'shop/manage.py';
  if (id === 'python_flask_zero_code') return 'shop/api.py';
  return undefined;
}

async function prepare(page: Page, id: Source['id'], recipe: Recipe, service: Scope, deployment?: string) {
  const selected = apps.find(option => option[3] === recipe.id)?.[2];
  const choice = recipe.method === 'ebpf' ? 'eBPF zero-code' : selected;
  await selectRecipe(page, { id, ...(choice ? { choice } : {}) }, deployment);
  const platform = await chooseSenderPlatform(page);
  await expect(page.locator('[data-platform-preview]')).toHaveCount(
    recipe.previewPlatforms?.includes(platform) ? 1 : 0
  );
  await enterService(page, service);
  const file = templateFile(recipe.id);
  if (file) {
    const entry = page.getByRole('textbox', { name: 'Application entry file' });
    await expect(entry).toHaveValue(
      recipe.method === 'ebpf' ? '' : recipe.framework === 'django' ? 'manage.py' : 'app.py'
    );
    await entry.fill('../unsafe;exit');
    await expect(entry).toHaveAttribute('aria-invalid', 'true');
    await expect(button(page, 'Next')).toBeDisabled();
    await entry.fill(file);
    await expect(entry).toHaveAttribute('aria-invalid', 'false');
    if (recipe.framework === 'django') {
      const module = page.getByRole('textbox', { name: 'Django settings module' });
      await expect(button(page, 'Next')).toBeDisabled();
      await module.fill('shop.settings.prod');
      await expect(button(page, 'Next')).toBeEnabled();
    }
    await capture(page, service.name + '-parameters');
  } else await configureSource(page, id, service.name);
  await button(page, 'Next').click();
  return platform;
}

function checkEntry(id: Source['id'], service: Scope, recipe: Recipe, guide: RenderResponse) {
  const setup = requestedSetup(id, service.name);
  const file = templateFile(recipe.id);
  if (file) {
    setup.entrypoint = file;
    const command = guide.blocks.find(
      block => block.id === (recipe.method === 'ebpf' ? 'start_preview_start_command' : 'start_start_command')
    );
    if (recipe.framework === 'django') {
      setup.djangoSettingsModule = 'shop.settings.prod';
      expect(command?.content).toContain(
        'cd shop && opentelemetry-instrument --logs_exporter otlp python manage.py runserver --noreload'
      );
      expect(guide.blocks.find(block => block.id === 'configure_exporter')?.content).toContain(
        "export DJANGO_SETTINGS_MODULE='shop.settings.prod'"
      );
    } else expect(command?.content).toContain(file);
  }
  for (const block of guide.blocks) {
    expect(block.content?.includes('/absolute/path/to/') ?? false, block.id).toBe(false);
  }
  return setup;
}

async function checkTemplate(
  page: Page,
  id: Source['id'],
  recipe: Recipe,
  service: Scope,
  platform: string,
  token: string,
  environment = 'vm'
) {
  const badges = await page
    .locator('[data-source-signal]')
    .evaluateAll(nodes => nodes.map(n => [n.getAttribute('data-source-signal'), n.getAttribute('data-capability')]));
  const response = await exchange(page, 'POST', '/api/instrumentation/render', () =>
    button(page, 'Generate guide').click()
  );
  expect(response.request().postData()?.includes(token)).toBe(false);
  expect((await response.text()).includes(token)).toBe(false);
  const guide = await responseData<RenderResponse>(response);
  const setup = checkEntry(id, service, recipe, guide);
  expect(response.request().postDataJSON()).toMatchObject({
    recipeId: recipe.id,
    service,
    platform,
    environment,
    setup
  });
  expect(guide.recipeId).toBe(recipe.id);
  expect(Object.fromEntries(badges)).toEqual(
    Object.fromEntries(Object.entries(guide.signals).filter(([, level]) => level !== 'unsupported'))
  );
  expect(guide.service).toEqual(service);
  await expect(page.locator('[data-instructions]')).toBeVisible();
  const stages = await checkInstructions(page, guide);
  if (recipe.method === 'ebpf') {
    await expect(page.locator('[data-guide-note="probeBuild"]')).toContainText('libbpf-dev');
    await expect(page.locator('[data-guide-note="probeDirectory"]')).toContainText('opentelemetry-go-instrumentation');
  }
  await expect(page.locator('main')).not.toContainText(
    /instrumentation\.v2\.|\{\{[^}]+\}\}|localized description is not installed/
  );
  for (const section of await page.locator('details[data-optional]:has(article)').all()) {
    if ((await section.getAttribute('open')) === null) await section.locator('summary').click();
  }
  const { hashes, downloads, phases, protectedIds } = await copyBlocks(page, guide, token);
  expect(protectedIds.length).toBeGreaterThan(0);
  expect((await page.locator('main').innerText()).includes(token)).toBe(false);
  await expect(button(page, 'Start signal check')).toBeEnabled();
  await button(page, 'Troubleshoot missing data').click();
  await expect(page.locator('[data-source-check]')).toBeVisible();
  await expect(page.locator('[data-check-signal]')).toHaveCount(
    Object.values(guide.signals).filter(s => s !== 'unsupported').length
  );
  await button(page, 'Troubleshoot missing data').click();
  await page.locator('[data-instructions]').scrollIntoViewIfNeeded();
  await capture(page, service.name + '-guide');
  return {
    id,
    recipe: recipe.id,
    environment,
    platform,
    service: service.name,
    stages,
    signals: guide.signals,
    phases,
    hashes,
    downloads
  };
}

async function checkProbeRequirements(page: Page, tag: string, token: string, recipe: Recipe) {
  const previews = [];
  for (const [environment, deployment] of Object.entries({ docker: 'Docker', kubernetes: 'Kubernetes' })) {
    const name = tag + '-probe-' + environment;
    const scope = { name, namespace: 'shop', environment: 'staging', serviceInstanceId: 'node-' + tag };
    const platform = await prepare(page, 'go', recipe, scope, deployment);
    await button(page, 'Use an existing token').click();
    await page.getByLabel('API token', { exact: true }).fill(token);
    const row = await checkTemplate(page, 'go', recipe, scope, platform, token, environment);
    expect(row.signals).toEqual({ traces: 'preview', metrics: 'unsupported', logs: 'unsupported' });
    const preparation = page.locator('[data-guide-preparation]');
    await expect(preparation).toContainText(deployment);
    await expect(preparation).toContainText(/PID namespace/);
    await expect(preparation).toContainText(/Go SDK/);
    await expect(preparation).toContainText(/no longer actively maintained/);
    await button(page, 'Start over').click();
    previews.push({ ...row, kernelAttachment: 'not-tested' });
  }
  evidence(tag + '-probe-deployments', previews);
}

export async function checkDirectoryGuides(page: Page, tag: string, catalog: { sources: Source[]; recipes: Recipe[] }) {
  const results = [];
  let token = '';
  try {
    for (const source of catalog.sources)
      for (const id of source.recipeIds) {
        const recipe = catalog.recipes.find(r => r.id === id)!;
        const run = tag + '-template-' + results.length;
        const service = { name: run, namespace: 'shop', environment: 'staging', serviceInstanceId: 'node-' + tag };
        results.push(
          await test.step('Open, configure, copy and download ' + id, async () => {
            const platform = await prepare(page, source.id, recipe, service);
            if (!token) {
              token = await issue(page, tag);
              await button(page, 'Copy token').click();
              expect(await page.evaluate(async value => (await navigator.clipboard.readText()) === value, token)).toBe(
                true
              );
              await page.evaluate(() => navigator.clipboard.writeText(''));
              await button(page, 'I saved this token').click();
            } else {
              await button(page, 'Use an existing token').click();
              await page.getByLabel('API token', { exact: true }).fill(token);
            }
            const result = await checkTemplate(page, source.id, recipe, service, platform, token);
            await button(page, 'Start over').click();
            return result;
          })
        );
      }
    expect(results.map(row => row.recipe).sort()).toEqual(catalog.recipes.map(row => row.id).sort());
    await checkProbeRequirements(
      page,
      tag,
      token,
      catalog.recipes.find(r => r.id === 'go_ebpf_preview')!
    );
    await checkSourceChanges(page, tag, token);
    evidence(tag + '-templates', results);
  } finally {
    await revoke(page, tag);
  }
}
