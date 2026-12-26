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

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type {
  HybridSetup,
  RenderRequest,
  RenderResponse,
  ServiceIdentity
} from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { chooseSenderPlatform } from '../telemetry-platform';
import { button, capture, evidence, exchange, expect, input, responseData } from './browser';
import { copyChecks } from './guide-steps';
import { setLaunch } from './launch-choices';
import { execute, tokenEnvironment } from './program';
import {
  copyBlocks,
  enterService,
  listenForReceipts,
  selectedProfile,
  selectRecipe,
  sha256,
  type Session
} from './wizard';
import { checkDestination } from './wizard-inputs';

function mergeDirectory(service: ServiceIdentity, recipe: string, profileId: string) {
  const { name, namespace, environment, serviceInstanceId, endpoint } = service;
  const scope = [namespace, environment, serviceInstanceId, endpoint, profileId].join('\0');
  return '.config/hertzbeat/' + name.replaceAll('/', '@') + '/' + recipe + '/' + sha256(scope).slice(0, 16);
}

export function mergeTarget(original: Session) {
  return {
    ...original,
    tag: 'hb-merge-' + original.tag,
    service: { ...original.service, name: original.tag + '-more' }
  };
}

async function details(page: Page, s: Session) {
  const launch = await setLaunch(page, 'merge', s.selection.id);
  await expect(button(page, /Use sample path|Try a local Python/)).toHaveCount(0);
  await expect(input(page, 'Collector ID')).toHaveCount(0);
  const hybrid: HybridSetup = {};
  if (s.recipe === 'hertzbeat_prometheus') {
    hybrid.metricsUrl = 'http://127.0.0.1:19502/metrics';
    await input(page, 'Prometheus metrics URL').fill(hybrid.metricsUrl);
    hybrid.timeoutSeconds = 5;
  }
  if (s.recipe === 'hertzbeat_host_metrics' || s.recipe === 'hertzbeat_prometheus') {
    await button(page, 'More collector options').click();
    await input(page, 'Collection interval (seconds)').fill('10');
    hybrid.intervalSeconds = 10;
  }
  if (s.recipe === 'nginx') {
    hybrid.requestUrl = 'http://127.0.0.1:19503/' + s.service.name + '-access';
    await input(page, 'Test request URL (optional)').fill(hybrid.requestUrl);
  }
  const managed = s.recipe.startsWith('hertzbeat_') || s.recipe === 'nginx';
  return { launch, ...(managed ? { hybrid } : {}) };
}

async function requestGuide(page: Page, s: Session) {
  await page.goto('/observability/integration');
  await selectRecipe(page, s.selection);
  const platform = await chooseSenderPlatform(page);
  await enterService(page, s.service);
  const options = await details(page, s);
  await capture(page, s.tag + '-fields');
  await button(page, 'Next').click();
  const destination = await checkDestination(page, s.selection, s.tag);
  await button(page, 'Use an existing token').click();
  await page.getByLabel('API token', { exact: true }).fill(s.token);
  const result = await exchange(page, 'POST', '/api/instrumentation/render', () =>
    button(page, 'Generate guide').click()
  );
  const setup = { ...options, transport: destination.transport };
  expect(result.request().postData()?.includes(s.token)).toBe(false);
  expect((result.request().postDataJSON() as RenderRequest).setup).toEqual(setup);
  const guide = await responseData<RenderResponse>(result);
  expect(JSON.stringify(guide).includes(s.token)).toBe(false);
  expect(guide.recipeId).toBe(s.recipe);
  expect(guide.service).toEqual(s.service);
  expect(guide.intakeProfile.id).toBe('server-direct');
  return { setup, guide, platform };
}

export async function mergedGuide(page: Page, s: Session): Promise<Session> {
  const { setup, guide, platform } = await requestGuide(page, s);
  const root = page.locator('[data-instructions]');
  await expect(root).toBeVisible();
  const prep = root.locator('[data-guide-preparation]');
  await expect(root.locator('[data-collector-package]')).toHaveCount(0);
  if (setup.hybrid) await expect(prep).toContainText('OTEL_RESOURCE_ATTRIBUTES');
  const preflight = setup.hybrid ? await copyChecks(page, root, true) : undefined;
  for (const section of await root.locator('details[data-optional]:not([open])').all())
    await section.locator('summary').click();
  const { blocks, hashes, downloads, protectedIds } = await copyBlocks(page, guide, s.token);
  expect(protectedIds).toEqual(['configure_environment']);
  const directory = mergeDirectory(guide.service, guide.recipeId, guide.intakeProfile.id);
  expect(blocks.configure_private_file).toContain('  dir="$HOME/' + directory + '"\n');
  expect(blocks.configure_load).toContain('if ! . "$HOME/' + directory + '/otel.env" ||');
  expect(downloads[blocks.merge_source ? 'merge_source' : 'configure_source']).toBe(
    hashes[blocks.merge_source ? 'merge_source' : 'configure_source']
  );
  expect(Object.keys(blocks).some(k => k.startsWith('merge_'))).toBe(true);
  expect(Object.values(blocks).some(b => b.includes('hertzbeat-sample.log'))).toBe(false);
  await prep.scrollIntoViewIfNeeded();
  await capture(page, s.tag + '-guide', [root.locator('pre,input,textarea')]);
  evidence(s.tag + '-guide', {
    recipe: s.recipe,
    service: s.service,
    platform,
    setup,
    intakeProfileId: guide.intakeProfile.id,
    hashes,
    downloads,
    preflight
  });
  return {
    ...s,
    page,
    blocks: preflight ? { ...blocks, preflight } : blocks,
    reports: listenForReceipts(page, s.service)
  };
}

function checkTokenFailure(dir: string, load: string) {
  const command = load + '\nprintf "continued:%s" "${HERTZBEAT_TOKEN:+set}"';
  const stale = { HERTZBEAT_TOKEN: 'synthetic-stale' };
  expect(() => execute(dir, '/bin/bash', ['-c', command], stale)).toThrow(/^Command failed with status 1$/);
  expect(execute(dir, '/bin/bash', ['--noprofile', '--norc', '-ic', command], stale)).toBe('continued:');
}

export function loadEnvironment(dir: string, s: Session) {
  const relative = mergeDirectory(s.service, s.recipe, selectedProfile(s.selection));
  const target = join(dir, relative, 'otel.env');
  const { configure_private_file: prepare, configure_environment: exports, configure_load: load } = s.blocks;
  expect(prepare).toBe(
    [
      '(',
      '  set -eu',
      '  umask 077',
      '  dir="$HOME/' + relative + '"',
      '  mkdir -p "$dir"',
      '  chmod 700 "$dir"',
      '  touch "$dir/otel.env"',
      '  chmod 600 "$dir/otel.env"',
      '  "${EDITOR:-vi}" "$dir/otel.env"',
      ')'
    ].join('\n')
  );
  expect(load).toBe(
    [
      'unset HERTZBEAT_TOKEN',
      'if ! . "$HOME/' + relative + '/otel.env" || [[ -z "${HERTZBEAT_TOKEN:-}" ]]; then',
      '  unset HERTZBEAT_TOKEN',
      "  echo 'FAIL: check otel.env for HERTZBEAT_TOKEN' >&2",
      '  case $- in *i*) return 1 2>/dev/null ;; *) exit 1 ;; esac',
      'fi'
    ].join('\n')
  );
  const expected = tokenEnvironment(exports, s.token);
  const paste = (value: string) => execute(dir, '/bin/bash', ['-c', prepare], { EDITOR: 'tee' }, value);
  expect(existsSync(target)).toBe(false);
  const tokenChecks = [];
  for (const [name, value] of Object.entries({
    missing: undefined,
    empty: '',
    failed: 'export HERTZBEAT_TOKEN=partial\nreturn 1'
  })) {
    if (value !== undefined) paste(value);
    checkTokenFailure(dir, load);
    tokenChecks.push(name);
  }
  // The test editor now pastes only the wizard export. No real token is provided in the parent environment.
  paste(exports);
  expect(readFileSync(target, 'utf8') === exports).toBe(true);
  const mode = statSync(target).mode & 0o777,
    parentMode = statSync(join(dir, relative)).mode & 0o777;
  expect([mode, parentMode]).toEqual([0o600, 0o700]);
  const loaded = execute(dir, '/bin/bash', ['-c', load + '\nprintf "%s" "$HERTZBEAT_TOKEN"']);
  expect(loaded === expected.HERTZBEAT_TOKEN).toBe(true);
  evidence(s.tag + '-loaded', {
    mode,
    parentMode,
    tokenChecks,
    prepare: sha256(prepare),
    load: sha256(load),
    environment: sha256(exports.replace(loaded, '${HERTZBEAT_TOKEN}'))
  });
  return { HERTZBEAT_TOKEN: loaded };
}
