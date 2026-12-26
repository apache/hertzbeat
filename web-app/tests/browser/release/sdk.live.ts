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
import type {
  CatalogResponse,
  RenderResponse
} from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { api, button, capture, evidence, exchange, expect, responseData, test } from './browser';
import { matchBlock } from './guide-steps';
import { checkHybridAuthentication } from './hybrid-auth';
import { prepareBranch } from './launch-choices';
import { python } from './managed';
import { verifyExistingProject } from './project';
import { prove, type Sample } from './readback';
import { platformName } from './sandbox';
import { observe, sha256, signals, startCheck, unitResets, withGuide, type Signal, type Session } from './wizard';

import { withContrib } from './contrib';
type Read = {
  anonymous: boolean;
  arch: string;
  framework: string;
  tag: string;
  protocol: string;
  code: string;
  traceId: string;
  value: number;
  versions: { runtime: string; sdk: string };
};

async function runExample(s: Session, framework: string, supported: Signal[]) {
  const { tag } = s;
  const anonymous = s.selection.anonymousCollector === true;
  const app = await test.step('Check the reviewed setup and run the copied program in a clean directory', async () => {
    const data = await python<Read>(
      'sdk',
      {
        framework,
        blocks: s.blocks,
        service: s.service,
        token: s.token,
        anonymous
      },
      async () => {
        const initial = await startCheck(s);
        for (const signal of supported) expect(initial.signals[signal].status).toBe('waiting');
      }
    );
    expect(data).toMatchObject({
      arch: platformName(),
      framework,
      tag,
      anonymous,
      protocol: 'http/protobuf',
      code: sha256(s.blocks.sdk_example),
      value: Buffer.byteLength(s.blocks.sdk_example)
    });
    expect(data.traceId).toMatch(/^[a-f0-9]{32}$/);
    expect(data.versions.sdk).toMatch(/^\d+\.\d+\.\d+$/);
    evidence(tag + '-runtime', data);
    return data;
  });
  const { traceId, value } = app;
  const items: Sample[] = [{ signal: 'traces', marker: 'checkout-' + tag, traceId, detail: true }];
  if (framework !== 'elixir')
    items.push(
      { signal: 'logs', marker: `read-${tag} ${value} bytes`, traceId },
      { signal: 'metrics', metric: 'checkout_source_size', value }
    );
  await prove(s, await observe(s, supported), items);
}

// Only the Swift shard supplies the anonymous Collector profile. Parse the copied drop-in without starting a unit.
async function checkAnonymousSwiftUnit(page: Page, name: string) {
  const unexpected: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/account/token/generate' || path === '/api/instrumentation/detect') unexpected.push(path);
  });
  await page.goto('/observability/integration');
  const catalog = await api<CatalogResponse>(page, '/api/instrumentation/catalog');
  const recipe = catalog.recipes.find(item => item.id === 'swift_sdk')!;
  const service = { name, namespace: 'shop', environment: 'canary', serviceInstanceId: 'node-' + name };
  const { launch, platform } = await prepareBranch(page, 'swift', recipe, 'systemd', service);
  const external = button(page, /^External OpenTelemetry Collector/);
  await external.click();
  await expect(external).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Create access token')).toHaveCount(0);
  const response = await exchange(page, 'POST', '/api/instrumentation/render', () =>
    button(page, 'Generate guide').click()
  );
  const intakeProfileId = 'external-none';
  expect(response.request().postDataJSON()).toMatchObject({
    recipeId: recipe.id,
    service,
    environment: 'vm',
    platform,
    intakeProfileId,
    setup: { launch, transport: 'http_protobuf' }
  });
  const guide = await responseData<RenderResponse>(response);
  expect(guide.intakeProfile).toMatchObject({
    id: intakeProfileId,
    authentication: 'none',
    kind: 'external_otel_collector'
  });
  expect(guide.service).toEqual(service);
  expect(guide.recipeId).toBe(recipe.id);
  const blocks: Record<string, string> = {};
  for (const block of guide.blocks.filter(item => item.content)) {
    const article = page.locator('[data-guide-block="' + block.id + '"]');
    expect(block.placeholders).toEqual([]);
    expect((await matchBlock(article, block.content!, '')).protectedBlock).toBe(false);
    await article.locator('[data-copy]').click();
    await expect(article.locator('[data-copy]')).toHaveText('Copied');
    const text = await page.evaluate(async () => {
      const copied = await navigator.clipboard.readText();
      await navigator.clipboard.writeText('');
      return copied;
    });
    expect(text === block.content).toBe(true);
    blocks[block.id] = text;
  }
  expect(blocks.configure_exporter).not.toMatch(/OTEL_EXPORTER_OTLP_HEADERS|Authorization|HERTZBEAT_TOKEN/i);
  expect(blocks.configure_launcher).toBe(
    '[Service]\nEnvironmentFile=/etc/hertzbeat/' +
      launch.target +
      '/otel.env' +
      unitResets +
      '\nUnsetEnvironment=OTEL_EXPORTER_OTLP_HEADERS'
  );
  const receipt = await python<{ status: string }>('unit_files', {
    recipe: recipe.id,
    intakeProfileId,
    launch,
    service,
    blocks
  });
  expect(receipt).toMatchObject({ status: 'verified', intakeProfileId, started: false, verification: 'offline' });
  evidence(name + '-unit', receipt);
  await page.locator('[data-guide-block="configure_launcher"]').scrollIntoViewIfNeeded();
  await capture(page, name + '-instructions');
  expect(unexpected).toEqual([]);
}

for (const framework of ['ruby', 'rust', 'cpp', 'swift', 'elixir'] as const) {
  test(
    framework + ' • run the copied Linux SDK example and read its own source',
    { tag: `@${framework}` },
    async ({ page, tag }) => {
      expect(platformName()).toBe('arm64');
      test.setTimeout(410_000);
      const supported: Signal[] = framework === 'elixir' ? ['traces'] : signals;
      const selection = { id: framework, recipe: framework + '_sdk', supported };
      await withGuide(page, tag, selection, s => runExample(s, framework, supported));
      await verifyExistingProject(page, tag, selection);
    }
  );
}

test(
  'swift • run the copied header-free SDK through an authenticated external Collector',
  { tag: '@swift-external' },
  async ({ page, tag }) => {
    test.setTimeout(490_000);
    expect(platformName()).toBe('arm64');
    await withGuide(page, tag + '-egress', { id: 'opentelemetry_collector', supported: signals }, async relay => {
      await withContrib(relay, 'http', async () => {
        const client = await page.context().newPage();
        const issued: string[] = [];
        client.on('request', r => {
          if (new URL(r.url()).pathname === '/api/account/token/generate') issued.push(r.method());
        });
        try {
          await checkHybridAuthentication(client, tag);
          await withGuide(
            client,
            tag,
            { id: 'swift', recipe: 'swift_sdk', supported: signals, anonymousCollector: true },
            async sdk => {
              expect(sdk.token).toBe('');
              expect(Object.values(sdk.blocks).some(b => b.includes(relay.token))).toBe(false);
              await runExample(sdk, 'swift', signals);
              expect(issued).toEqual([]);
            }
          );
          await verifyExistingProject(client, tag, {
            id: 'swift',
            recipe: 'swift_sdk',
            supported: signals,
            anonymousCollector: true
          });
          expect(issued).toEqual([]);
        } finally {
          await client.close();
        }
      });
    });
    await test.step('Clear inherited Swift headers for an anonymous systemd service', async () => {
      const unitPage = await page.context().newPage();
      try {
        await checkAnonymousSwiftUnit(unitPage, tag + '-systemd');
      } finally {
        await unitPage.close();
      }
    });
  }
);
