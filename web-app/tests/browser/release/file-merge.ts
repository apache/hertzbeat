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
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type {
  RenderRequest,
  RenderResponse
} from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { chooseSenderPlatform } from '../telemetry-platform';
import { button, capture, evidence, exchange, expect, input, responseData, test } from './browser';
import { copyChecks } from './guide-steps';
import { startLogCheck } from './log-readiness';
import { privateLogs, type edge } from './managed';
import { chooseOption } from './choose-option';
import { write } from './program';
import { prove, query } from './readback';
import { copyBlocks, enterService, listenForReceipts, observe, selectRecipe, type Session } from './wizard';

async function mergeGuide(page: Page, original: Session, logPath: string): Promise<Session> {
  const { token, selection, recipe } = original;
  const service = { ...original.service, name: original.tag + '-more' };
  const tag = 'merged-' + original.tag;
  await page.goto('/observability/integration');
  await selectRecipe(page, selection);
  const platform = await chooseSenderPlatform(page);
  await enterService(page, service);
  await chooseOption(
    page,
    page.getByRole('combobox', { name: 'Collector configuration', exact: true }),
    'Merge into existing configuration'
  );
  await expect(button(page, /Use sample path/)).toHaveCount(0);
  await expect(input(page, 'Collector ID')).toHaveCount(0);
  await input(page, 'Log file or pattern').fill(logPath);
  await button(page, 'More collector options').click();
  await input(page, 'Log path profile').fill('billing');
  await capture(page, tag + '-fields');
  await button(page, 'Next').click();
  await button(page, 'Use an existing token').click();
  await page.getByLabel('API token', { exact: true }).fill(token);
  const response = await exchange(page, 'POST', '/api/instrumentation/render', () =>
    button(page, 'Generate guide').click()
  );
  const setup = { launch: { mode: 'merge' }, transport: 'http_protobuf', hybrid: { logPath, pathProfile: 'billing' } };
  expect(response.request().postData()?.includes(token)).toBe(false);
  expect((response.request().postDataJSON() as RenderRequest).setup).toEqual(setup);
  const guide = await responseData<RenderResponse>(response);
  expect(guide.recipeId).toBe(recipe);
  expect(guide.service).toEqual(service);
  expect(guide.intakeProfile.id).toBe('server-direct');
  const root = page.locator('[data-instructions]');
  const prep = root.locator('[data-guide-preparation]');
  await expect(prep).toContainText('OTEL_RESOURCE_ATTRIBUTES');
  await expect(root.locator('[data-collector-package]')).toHaveCount(0);
  const preflight = await copyChecks(page, root, true);
  expect(preflight).toContain("test -f '" + logPath + "'");
  for (const section of await root.locator('details[data-optional]:not([open])').all())
    await section.locator('summary').click();
  const { blocks, hashes, downloads, protectedIds } = await copyBlocks(page, guide, token);
  expect(protectedIds).toEqual(['configure_environment']);
  expect(downloads.merge_source).toBe(hashes.merge_source);
  expect(Object.keys(blocks).sort()).toEqual([
    'configure_environment',
    'configure_load',
    'configure_private_file',
    'merge_source'
  ]);
  expect(blocks.merge_source).toContain(logPath);
  expect(Object.values(blocks).some(b => b.includes('hertzbeat-sample.log'))).toBe(false);
  await prep.scrollIntoViewIfNeeded();
  await capture(page, tag + '-guide', [root.locator('pre,input,textarea')]);
  evidence(tag + '-guide', {
    recipe,
    service,
    platform,
    setup,
    intakeProfileId: guide.intakeProfile.id,
    hashes,
    downloads,
    preflight,
    fragment: blocks.merge_source
  });
  return {
    selection,
    recipe,
    service,
    tag,
    page,
    token,
    blocks: { ...blocks, preflight },
    reports: listenForReceipts(page, service)
  };
}

async function checkBoth(old: Session, added: Session, start: number) {
  const more = old.tag + '-more-new';
  const expected = [
    old.tag + '-initial',
    old.tag + '-offline',
    old.tag + '-resumed',
    old.tag + '-merge-offline',
    old.tag + '-merge-online'
  ];
  const scan = async (s: Session) => {
    const range = { start, end: Date.now() };
    return { range, ...(await query(s.service, range, { signal: 'logs' })) };
  };
  await expect
    .poll(async () => (await scan(old)).rows.map(row => row.body).sort(), { timeout: 30000 })
    .toEqual(expected.sort());
  const before = await scan(old),
    after = await scan(added);
  expect(before.rows.map(r => r.body).sort()).toEqual(expected);
  expect(after.rows.map(r => r.body)).toEqual([more]);
  evidence(added.tag + '-positions', { before, after });
}

export async function checkFileMerge(old: Session, collector: ReturnType<typeof edge>, sample: string, start: number) {
  const page = await old.page.context().newPage();
  const directory = join(privateLogs(), old.tag + '-more');
  const file = join(directory, 'active.log');
  try {
    mkdirSync(directory, { mode: 0o700 });
    write(directory, 'active.log', 'before-merge-' + old.tag + 'y'.repeat(1200) + '\n');
    const added = await test.step('Merge a second application file through the wizard with the existing token', () =>
      mergeGuide(page, old, file));
    await test.step('Restart the same installation with both copied sources and verify their separate scopes', async () => {
      appendFileSync(sample, old.tag + '-merge-offline\n');
      const { excludeReplay } = await startLogCheck(added, collector, () => collector.merge(added));
      await observe(added, [], Date.now() + 2500);
      appendFileSync(sample, old.tag + '-merge-online\n');
      const marker = old.tag + '-more-new';
      appendFileSync(file, marker + '\n');
      await prove(added, await observe(added, ['logs']), [
        { signal: 'logs', marker, exclude: 'before-merge-' + old.tag }
      ]);
      await excludeReplay();
      await checkBoth(old, added, start);
    });
  } finally {
    await page.close();
  }
}
