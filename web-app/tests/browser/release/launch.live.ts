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

import { verifyProject } from './guide-steps';
import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import type {
  CatalogResponse,
  DetectionResponse,
  DetectionRequest,
  RenderRequest,
  RenderResponse
} from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { api, button, capture, evidence, exchange, expect, login, responseData, test } from './browser';
import { prepareBranch } from './launch-choices';
import { python } from './managed';
import { checkKubernetes } from './source-changes';
import type { sourceTitles } from './sources';
import { copyBlocks, issue, revoke, sha256, signals, unitResets, type Scope } from './wizard';

const scenarios = JSON.parse(readFileSync('../e2e/release/launch.json', 'utf8')) as Record<
  string,
  Record<string, string[]>
>;
type Branch = Awaited<ReturnType<typeof prepareBranch>>;

async function checkEmpty(page: Page, guide: RenderResponse, branch: Branch, service: Scope) {
  const mode = branch.launch.mode;
  await button(page, 'Troubleshoot missing data').click();
  await expect(page.locator('[data-check-launch="' + mode + '"]')).toBeVisible();
  const enabled = signals.filter(signal => guide.signals[signal] !== 'unsupported');
  await expect(page.locator('[data-check-signal]')).toHaveCount(enabled.length);
  await expect(page.locator('[data-help-topic]')).not.toContainText(/instrumentation\.launch|\{\{/);
  await button(page, 'Troubleshoot missing data').click();
  const response = await exchange(page, 'POST', '/api/instrumentation/detect', () =>
    button(page, 'Start signal check').click()
  );
  const request = response.request().postDataJSON() as DetectionRequest;
  expect(request).not.toHaveProperty('setup');
  expect(request).toMatchObject({ service, recipeId: guide.recipeId, environment: branch.environment });
  const check = await responseData<DetectionResponse>(response);
  expect(check.context).toMatchObject({ service, recipeId: guide.recipeId, intakeProfileId: guide.intakeProfile.id });
  expect(check.polling.decision).toBe('continue_polling');
  for (const signal of signals)
    expect(check.signals[signal].status).toBe(enabled.includes(signal) ? 'waiting' : 'unsupported');
  await expect(page.locator('[data-received]')).toHaveAttribute('data-received', '');
  await expect(page.getByRole('link', { name: 'Open in Explore' })).toHaveCount(0);
  await button(page, 'Start over').click();
  await expect(page.locator('[data-guide-block],[data-received]')).toHaveCount(0);
}

function checkProgram(recipe: string, branch: Branch, blocks: Record<string, string>) {
  const { mode, target } = branch.launch;
  const text = Object.entries(blocks)
    .filter(([id]) => !['configure_exporter', 'configure_environment'].includes(id))
    .map(pair => pair[1])
    .join('\n');
  expect(blocks).not.toHaveProperty('start_start_command');
  expect(blocks).not.toHaveProperty('start_script_command');
  expect(text).not.toMatch(/Bearer (?!\$\{env:HERTZBEAT_TOKEN\}|SECRET\[hertzbeat.token\])/);
  if (target) expect(text).toContain(target);
  if (recipe === 'go_go_generic_sdk' && ['integrate', 'script', 'systemd'].includes(mode)) {
    expect(text).not.toContain('go mod init');
    if (mode === 'integrate') expect(blocks.install_install_command).toMatch(/^go get /);
    else expect(text).not.toContain('go get ');
  }
  if (mode === 'merge') {
    expect(text).not.toMatch(/hertzbeat-sample\.log|read_from: beginning|stdin \{\}|wizard\.yml/);
    expect(blocks.configure_environment?.includes('export IDENTITY=')).toBe(false);
    expect(Object.keys(blocks).some(id => id.startsWith('merge_'))).toBe(true);
    return;
  }
  if (mode === 'integrate') {
    expect(Object.keys(blocks)).not.toContain('sdk_run');
    expect(text).toMatch(/otel|OpenTelemetry|opentelemetry/i);
    return;
  }
  expect(blocks.configure_exporter?.includes('export ')).toBe(
    ['script', 'npm', 'tomcat', 'jboss', 'flask', 'gunicorn', 'artisan', 'queue'].includes(mode)
  );
  checkLaunch(recipe, branch, blocks);
}

function checkLaunch(recipe: string, branch: Branch, blocks: Record<string, string>) {
  const { mode, target } = branch.launch;
  if (['systemd', 'fpm', 'apache'].includes(mode)) {
    const file = '\nEnvironmentFile=/etc/hertzbeat/' + target + '/';
    const node = recipe.startsWith('nodejs_');
    expect(blocks.configure_launcher).toBe(
      '[Service]' + file + 'otel.env' + unitResets + (node ? file + 'node.env' : '')
    );
    if (node) {
      expect(blocks.configure_exporter.includes('NODE_OPTIONS=')).toBe(false);
      expect(blocks.configure_service_file.split('\n')).toContain(
        "  const file = require.resolve('@opentelemetry/auto-instrumentations-node/register');"
      );
      expect(blocks.configure_service_file.split('\n').at(-2)).toBe(
        'printf "NODE_OPTIONS=\'--require %s\'\\n" "$preload" | sudo tee /etc/hertzbeat/' +
          target +
          '/node.env >/dev/null'
      );
    }
  } else if (branch.environment === 'vm') {
    checkNodeLauncher(recipe, mode, blocks);
    expect(blocks.send_launch).toBeTruthy();
    if (mode === 'script') expect(blocks.send_launch).toBe('./' + target);
    if (mode === 'pm2') expect(blocks.send_launch).toContain('--update-env');
    if (mode === 'gunicorn')
      expect(blocks.configure_wrapper).toContain('opentelemetry-instrument --logs_exporter otlp gunicorn');
  } else if (mode === 'kubernetes') {
    expect(branch.launch).toEqual({ mode, target: 'orders-api', namespace: 'cluster-ns', container: 'app' });
    checkKubernetes(branch.launch, blocks);
  } else {
    if (recipe === 'go_go_generic_sdk') checkGoImage(blocks);
    else if (!recipe.startsWith('generic_')) expect(blocks.configure_image).toContain('CMD [');
    if (recipe.startsWith('php_')) checkPhpImage(blocks);
    checkContainerStart(branch, blocks, recipe.startsWith('generic_'));
  }
}

function checkNodeLauncher(recipe: string, mode: string, blocks: Record<string, string>) {
  if (!recipe.startsWith('nodejs_')) return;
  const prepare = blocks.configure_private_file;
  const dir = prepare.match(/^ {2}dir="\$HOME(\/\.config\/hertzbeat\/[^"]+\/[0-9a-f]{16})"$/m)?.[1];
  expect(dir).toBeTruthy();
  expect(prepare).toContain("require.resolve('@opentelemetry/auto-instrumentations-node/register')");
  expect(prepare).toContain('printf \'%s\\n\' "$preload" > "$dir/node.preload"\n  chmod 600 "$dir/node.preload"');
  if (mode === 'pm2') {
    expect(blocks.configure_ecosystem).toContain("require('node:os').homedir() + '" + dir + "/node.preload'");
    expect(blocks.configure_ecosystem).toContain("[`OTEL_EXPORTER_OTLP_${signal}_${key}`, '']");
    expect(blocks.configure_ecosystem).not.toContain('require.resolve(');
    return;
  }
  const load = [
    'otel_dir="$HOME' + dir + '"',
    '. "$otel_dir/otel.env"',
    'IFS= read -r hb_preload < "$otel_dir/node.preload" || exit 1',
    'test -n "$hb_preload" || exit 1',
    'export NODE_OPTIONS="${NODE_OPTIONS:-} --require $hb_preload"'
  ].join('\n');
  if (mode === 'npm')
    expect(blocks.configure_wrapper).toBe('#!/bin/bash\nset -e\n' + load + '\nexec npm run serve:orders');
  else expect(blocks.configure_launcher).toBe(load);
}

async function checkContainerOrder(root: Locator, branch: Branch, recipe: string) {
  const mode = branch.launch.mode;
  if (mode !== 'compose' && mode !== 'docker') return;
  const prep = recipe.startsWith('generic_') ? 'configure_pull' : 'configure_build';
  const expected = ['configure_private_file', 'configure_exporter'];
  if (mode === 'compose') expected.push('configure_compose');
  expected.push(prep, 'send_' + mode);
  const order = await root
    .locator('[data-guide-block]')
    .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-guide-block')!));
  expect(order.filter(id => expected.includes(id))).toEqual(expected);
  await expect(root.locator(`[data-phase="prepare"] [data-guide-block="${prep}"]`)).toBeVisible();
  await expect(root.locator(`[data-phase="send"] [data-guide-block="send_${mode}"]`)).toBeVisible();
}

function checkContainerStart(branch: Branch, blocks: Record<string, string>, instrumented: boolean) {
  const { mode, target } = branch.launch;
  expect(blocks).not.toHaveProperty(instrumented ? 'configure_build' : 'configure_pull');
  if (mode === 'compose') {
    const validate = 'docker compose config --quiet && ';
    expect(blocks.configure_compose).toContain('env_file:');
    if (instrumented) expect(blocks.configure_pull).toBe(validate + 'docker compose pull --policy missing ' + target);
    else expect(blocks.configure_build).toBe(validate + 'docker compose build ' + target);
    const policy = instrumented ? 'missing' : 'never';
    expect(blocks.send_compose).toBe(
      'docker compose up -d --no-build --pull ' + policy + ' --no-deps --force-recreate ' + target
    );
  } else {
    if (instrumented)
      expect(blocks.configure_pull).toBe(
        'docker image inspect ' + target + ' >/dev/null 2>&1 || docker pull ' + target
      );
    else expect(blocks.configure_build).toBe('docker build -t ' + target + ' .');
    expect(blocks.send_docker).toContain('--env-file');
  }
}

function checkPhpImage(blocks: Record<string, string>) {
  const archive = 'opentelemetry-1.5.0.tgz';
  const verified = blocks.install_install_and_verify_command;
  expect(verified).toContain('curl -fL -o ' + archive + ' https://pecl.php.net/get/' + archive);
  expect(verified).toContain('796676e071b2c6502c4dbdacccd1a2b29e12bf81d5d514b7ba85ce37de232073  ' + archive + "'");
  expect(verified).toContain('sha256sum -c -');
  expect(blocks.install_install_command).toContain('composer require ');
  expect(blocks.configure_image).toContain('COPY ' + archive + ' /tmp/');
  expect(blocks.configure_image).toContain('docker-php-ext-install -j2 opentelemetry');
  expect(blocks.configure_image).toContain('php --ri opentelemetry');
  expect(blocks.configure_image).not.toMatch(/pecl install|grpc|Authorization/);
  expect(blocks).not.toHaveProperty('install_pecl');
}

function checkGoImage(blocks: Record<string, string>) {
  expect(blocks).not.toHaveProperty('configure_image');
  expect(Object.values(blocks).join('\n')).not.toContain('cmd/application');
  expect(blocks.install_install_command).toMatch(/^go get /);
  expect(blocks.start_sdk_initialization).toMatch(/^package main/);
  expect(blocks.start_application_startup).toBe('defer startTelemetry()()');
  expect(blocks.go_operation).toBe('defer observeOperation()()');
}

function verifyDjangoSettings(request: RenderRequest, guide: RenderResponse, branch: Branch) {
  expect(request.setup?.djangoSettingsModule).toBe('shop.settings.production');
  const exporter = guide.blocks.find(block => block.id === 'configure_exporter');
  const assignment =
    branch.environment === 'vm'
      ? "export DJANGO_SETTINGS_MODULE='shop.settings.production'"
      : 'DJANGO_SETTINGS_MODULE=shop.settings.production';
  expect(exporter?.content?.split('\n')).toContain(assignment);
}

async function verifyUnit(
  recipe: string,
  branch: Branch,
  service: Scope,
  blocks: Record<string, string>,
  token: string
) {
  const launch = branch.launch;
  if (!['systemd', 'apache', 'fpm'].includes(launch.mode)) return;
  const copied = Object.fromEntries(
    Object.entries(blocks).filter(([id]) => id.startsWith('configure_') || id === 'send_launch')
  );
  copied.configure_exporter = copied.configure_exporter.replaceAll(token, '${HERTZBEAT_TOKEN}');
  expect(Object.values(copied).some(value => value.includes(token))).toBe(false);
  const unit = launch.target;
  if (recipe === 'swift_sdk') {
    expect(copied.configure_exporter.split('\n')).toContain(
      'OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20${HERTZBEAT_TOKEN}'
    );
    expect(copied.configure_launcher).toContain(unitResets);
    expect(copied.configure_launcher).not.toContain('UnsetEnvironment=OTEL_EXPORTER_OTLP_HEADERS');
  }
  const restart = 'sudo systemctl daemon-reload && sudo systemctl restart ' + unit + ' && systemctl is-active ' + unit;
  if (launch.mode === 'systemd') expect(copied.send_launch).toBe(restart);
  else {
    const template = copied.configure_exporter.split('\n');
    expect(template.pop()).toBe('OTEL_PHP_AUTOLOAD_ENABLED=true');
    const scope = sha256([launch.mode, template.join('\n'), ''].join('\0'));
    for (const id of ['configure_service_file', 'configure_dropin', 'send_launch']) {
      const lines = copied[id].split('\n');
      expect(lines).toContain('  unit=' + unit);
      expect(lines).toContain('  scope=' + scope);
      expect(lines).toContain('  owner="$dir/site-$scope-${project%% *}"');
      expect(lines).toContain('  sudo test -d "$owner" || stop \'Conflict. Check the site and unit.\'');
      expect(lines.every(line => line.length <= 80)).toBe(true);
      expect(lines.filter(line => line.includes('read -r -p'))).toEqual(
        id === 'configure_service_file' ? ['    read -r -p "Dedicated site only. Type $unit to confirm: " answer'] : []
      );
    }
    expect(copied.send_launch.split('\n').slice(-4)).toEqual([
      '  sudo systemctl daemon-reload &&',
      '  sudo systemctl restart "$unit" &&',
      '  systemctl is-active "$unit"',
      ')'
    ]);
  }
  const result = await python<{ status: string; reason?: string }>('unit_files', {
    recipe,
    intakeProfileId: 'server-direct',
    launch,
    service,
    blocks: copied
  });
  evidence(service.name + '-unit', result);
  expect(result.status, result.reason ?? 'Native systemd drop-in verification').toBe('verified');
}

async function checkServiceNote(root: Locator, recipe: string, branch: Branch) {
  const mode = branch.launch.mode;
  const site = mode === 'fpm' || mode === 'apache';
  const node = mode === 'systemd' && recipe.startsWith('nodejs_');
  await expect(root.locator('[data-guide-note="siteUnit"], [data-guide-note="nodeUnit"]')).toHaveCount(
    site || node ? 1 : 0
  );
  if (site || node) {
    const file = root.locator('[data-guide-block="configure_service_file"]');
    const hint = file.locator(site ? '[data-guide-note="siteUnit"]' : '[data-guide-note="nodeUnit"]');
    await expect(hint).toBeVisible();
    for (const word of site ? ['composer.json', '.service'] : ['package.json', 'node.env'])
      await expect(hint).toContainText(word);
    await expect(file.locator('[data-guide-note] ~ pre')).toHaveCount(1);
  }
}

async function checkWorkload(root: Locator, recipe: string, branch: Branch) {
  const note = root.locator('[data-workload]');
  if (branch.environment !== 'kubernetes' || recipe.startsWith('generic_')) {
    await expect(note).toHaveCount(0);
    return;
  }
  const key = recipe.startsWith('python_django')
    ? 'django'
    : recipe.startsWith('php_laravel')
      ? 'laravel'
      : recipe.split('_')[0];
  const markers = new Map([
    ['java', '-javaagent'],
    ['dotnet', 'instrument.sh'],
    ['nodejs', 'NODE_OPTIONS'],
    ['go', 'Go SDK'],
    ['php', 'OTEL_PHP_AUTOLOAD_ENABLED=true'],
    ['laravel', 'bootstrap/cache'],
    ['python', 'opentelemetry-instrument'],
    ['django', 'opentelemetry-instrument']
  ]);
  expect(markers.has(key)).toBe(true);
  await expect(note).toBeVisible();
  await expect(note).toContainText(markers.get(key)!);
}

async function renderBranch(page: Page, recipe: string, service: Scope, token: string, branch: Branch) {
  const response = await exchange(page, 'POST', '/api/instrumentation/render', () =>
    button(page, 'Generate guide').click()
  );
  const request = response.request().postDataJSON() as RenderRequest;
  expect(JSON.stringify(request).includes(token)).toBe(false);
  expect(request).toMatchObject({
    service,
    recipeId: recipe,
    environment: branch.environment,
    platform: branch.platform
  });
  expect(request.setup?.launch).toEqual(branch.launch);
  if (branch.environment !== 'docker') expect(request.setup).not.toHaveProperty('entrypoint');
  const guide = await responseData<RenderResponse>(response);
  expect(guide.recipeId).toBe(recipe);
  if (recipe === 'swift_sdk' && branch.launch.mode === 'systemd') {
    expect(request.intakeProfileId).toBe('server-direct');
    expect(guide.intakeProfile).toMatchObject({ id: 'server-direct', authentication: 'bearer_token' });
  }
  if (recipe === 'python_django_zero_code') verifyDjangoSettings(request, guide, branch);
  expect(guide.service).toEqual(service);
  expect(JSON.stringify(guide).includes(token)).toBe(false);
  const root = page.locator('[data-instructions]');
  await expect(root).toBeVisible();
  await checkServiceNote(root, recipe, branch);
  await checkWorkload(root, recipe, branch);
  if (branch.launch.mode === 'integrate') await verifyProject(root);
  for (const section of await root.locator('details[data-optional]').all()) {
    if (!(await section.evaluate(el => el.hasAttribute('open')))) await section.locator('summary').click();
    await expect(section).toHaveJSProperty('open', true);
  }
  await expect(root).not.toContainText(
    /instrumentation\.(launch|instructions)|\{\{[^}]+\}\}|localized description is not installed/
  );
  const { blocks, hashes, downloads, protectedIds, phases } = await copyBlocks(page, guide, token);
  expect(protectedIds).toEqual([branch.launch.mode === 'merge' ? 'configure_environment' : 'configure_exporter']);
  checkProgram(recipe, branch, blocks);
  await checkContainerOrder(root, branch, recipe);
  await verifyUnit(recipe, branch, service, blocks, token);
  expect((await page.locator('main').innerText()).includes(token)).toBe(false);
  await root.locator('[data-guide-traffic]').scrollIntoViewIfNeeded();
  await capture(page, service.name + '-instructions');
  await checkEmpty(page, guide, branch, service);
  return {
    recipe,
    mode: branch.launch.mode,
    ...branch,
    name: service.name,
    signals: guide.signals,
    hashes,
    downloads,
    phases,
    checks: ['form', 'render', 'clipboard', 'diagnosis', 'empty-window']
  };
}

for (const [group, plans] of Object.entries(scenarios)) {
  test('Conditional installation and empty scope • ' + group, { tag: '@' + group }, async ({ page, tag }) => {
    test.setTimeout(420_000);
    await login(page, '/observability/integration');
    const catalog = await api<CatalogResponse>(page, '/api/instrumentation/catalog');
    const rows: Awaited<ReturnType<typeof renderBranch>>[] = [];
    let token = '';
    try {
      for (const [id, modes] of Object.entries(plans)) {
        const recipe = catalog.recipes.find(item => item.id === id)!;
        const source = catalog.sources.find(item => item.recipeIds.includes(id))!;
        for (const mode of modes) {
          const service: Scope = {
            name: tag + '-branch-' + rows.length,
            environment: 'canary',
            namespace: 'shop',
            serviceInstanceId: 'node-' + tag
          };
          const row = await test.step('Use ' + id + ' via ' + mode, async () => {
            const branch = await prepareBranch(page, source.id as keyof typeof sourceTitles, recipe, mode, service);
            if (!token) {
              token = await issue(page, tag);
              await button(page, 'I saved this token').click();
            } else {
              await button(page, 'Use an existing token').click();
              await page.getByLabel('API token', { exact: true }).fill(token);
            }
            return renderBranch(page, id, service, token, branch);
          });
          rows.push(row);
        }
      }
      evidence(tag + '-branches', rows);
    } finally {
      await revoke(page, tag);
    }
  });
}
