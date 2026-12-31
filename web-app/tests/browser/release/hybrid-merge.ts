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
import { button, capture, evidence, exchange, expect, responseData, test } from './browser';
import { copyChecks } from './guide-steps';
import { startLogCheck } from './log-readiness';
import { edge, privateLogs } from './managed';
import { mergedGuide, mergeTarget } from './merge-guide';
import { sampleFile } from './program';
import { prove, query } from './readback';
import {
  copyBlocks,
  enterService,
  listenForReceipts,
  observe,
  selectRecipe,
  type Selection,
  type Session
} from './wizard';
import { configureSource, requestedSetup } from './wizard-inputs';

// Start from a second, real file-tail installation. A new receiver must keep the previous file stream and offsets.
async function existingFile(page: Page, original: Session): Promise<Session> {
  const { token } = original;
  const tag = 'hb-existing-' + original.tag;
  const service = { ...original.service, name: tag };
  // Incoming OTLP attributes and the Prometheus target instance must not rename the existing file stream.
  if (original.recipe === 'hertzbeat_hybrid_collector') {
    service.namespace = 'existing';
    service.environment = 'before';
  }
  if (['hertzbeat_hybrid_collector', 'hertzbeat_prometheus'].includes(original.recipe))
    service.serviceInstanceId = 'prior-' + tag;
  const recipe = 'hertzbeat_file_logs';
  const selection: Selection = { id: recipe, supported: ['logs'] };
  await page.goto('/observability/integration');
  await selectRecipe(page, selection);
  const platform = await chooseSenderPlatform(page);
  await enterService(page, service);
  await configureSource(page, recipe, tag);
  await button(page, 'Next').click();
  await button(page, 'Use an existing token').click();
  await page.getByLabel('API token', { exact: true }).fill(token);
  const result = await exchange(page, 'POST', '/api/instrumentation/render', () =>
    button(page, 'Generate guide').click()
  );
  const setup = requestedSetup(recipe, tag, false);
  expect(result.request().postData()?.includes(token)).toBe(false);
  expect((result.request().postDataJSON() as RenderRequest).setup).toEqual(setup);
  const guide = await responseData<RenderResponse>(result);
  expect(guide.recipeId).toEqual(recipe);
  expect(guide.intakeProfile.id).toBe('server-direct');
  const root = page.locator('[data-instructions]');
  const checks = await copyChecks(page, root);
  for (const section of await root.locator('details[data-optional]:not([open])').all())
    await section.locator('summary').click();
  const { blocks, hashes, downloads, protectedIds } = await copyBlocks(page, guide, token);
  expect(protectedIds).toEqual(['configure_environment']);
  expect(downloads.configure_source).toBe(hashes.configure_source);
  await capture(page, tag + '-guide', [root.locator('pre,input,textarea')]);
  evidence(tag + '-guide', {
    recipe,
    service,
    platform,
    setup,
    intakeProfileId: guide.intakeProfile.id,
    hashes,
    downloads,
    steps: { checks }
  });
  return {
    tag,
    selection,
    recipe,
    service,
    page,
    token,
    blocks: { ...blocks, preflight: checks },
    reports: listenForReceipts(page, service)
  };
}

async function readOriginal(s: Session, collector: ReturnType<typeof edge>) {
  const dir = join(privateLogs(), s.tag);
  mkdirSync(dir, { mode: 0o700 });
  sampleFile(dir, s.blocks.create_sample, undefined, true);
  const { start, excludeReplay } = await startLogCheck(s, collector);
  const marker = s.tag + '-initial';
  sampleFile(dir, s.blocks.append_sample, marker, true);
  await prove(s, await observe(s, ['logs']), [{ signal: 'logs', marker }]);
  await excludeReplay();
  return { start, log: join(dir, 'hertzbeat-sample.log') };
}

async function checkOriginal(s: Session, start: number, log: string) {
  appendFileSync(log, s.tag + '-online\n');
  const queryAll = async () => {
    const range = { start, end: Date.now() };
    return { range, ...(await query(s.service, range, { signal: 'logs' })) };
  };
  const markers = ['initial', 'offline', 'online'].map(k => s.tag + '-' + k).sort();
  await expect
    .poll(async () => (await queryAll()).rows.map(row => row.body).sort(), { timeout: 30000 })
    .toEqual(markers);
  const all = await queryAll();
  expect(all.rows.map(row => row.body).sort()).toEqual(markers);
  evidence(s.tag + '-retained', all);
}

export async function addToHybrid(original: Session, verify: (added: Session) => Promise<void>) {
  const page = await original.page.context().newPage();
  try {
    const s = await test.step('Prepare an existing file-tail installation with commands from a second real guide', () =>
      existingFile(page, original));
    const collector = edge(s);
    try {
      const { start, log } =
        await test.step('Prove the original service and actual file offset before adding another source', () =>
          readOriginal(s, collector));
      const target = mergeTarget({ ...original, tag: s.tag });
      const added = await test.step('Use the same destination and token for the additional source', () =>
        mergedGuide(page, target));
      await collector.stop();
      appendFileSync(log, s.tag + '-offline\n');
      const merge = () => collector.merge(added);
      const logs = added.recipe === 'nginx' ? await startLogCheck(added, collector, merge) : await merge();
      await test.step('Verify the new source through the merged Java-managed runtime', () => verify(added));
      await logs?.excludeReplay();
      await test.step('Keep the original file stream, scope and offsets across the same JVM installation', () =>
        checkOriginal(s, start, log));
    } finally {
      await collector.stop();
    }
  } finally {
    await page.close();
  }
}
