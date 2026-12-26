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
import { chooseSenderPlatform } from '../telemetry-platform';
import { api, button, capture, evidence, expect, request, test } from './browser';
import { enterService, selectRecipe, type Scope } from './wizard';
import { configureSource, managedInputs } from './wizard-inputs';

async function rejectHybridRequests(page: Page, service: Scope, platform: string) {
  const checked = [];
  for (const recipeId of [
    'hertzbeat_hybrid_collector',
    'hertzbeat_host_metrics',
    'hertzbeat_file_logs',
    'nginx',
    'hertzbeat_prometheus'
  ]) {
    const selection = {
      schemaVersion: 2,
      sourceKind: 'existing_opentelemetry',
      recipeId,
      environment: 'vm',
      platform,
      service,
      intakeProfileId: 'external-none'
    };
    const fresh = managedInputs(recipeId, service.name);
    const merge = Object.fromEntries(
      Object.entries(fresh ?? {}).filter(
        ([key]) => !['identity', 'managerHost', 'managerPort', 'collectorIp'].includes(key)
      )
    );
    for (const mode of ['fresh', 'merge', 'detect']) {
      const action = mode === 'detect' ? 'detect' : 'render';
      const setup = {
        transport: 'http_protobuf',
        ...(mode === 'merge' ? { hybrid: merge, launch: { mode } } : { hybrid: fresh })
      };
      const data = mode === 'detect' ? { ...selection, startedAt: Date.now() - 100 } : { ...selection, setup };
      if (action === 'render') {
        const guide = await api(page, '/api/instrumentation/render', 'POST', {
          ...data,
          intakeProfileId: 'server-direct'
        });
        expect(guide).toMatchObject({ recipeId, service, intakeProfile: { id: 'server-direct' } });
      }
      const r = await request(page, '/api/instrumentation/' + action, 'POST', data);
      const body = (await r.json()) as { code: number; msg: string };
      expect(body, recipeId + ' ' + mode).toEqual({
        code: 1,
        data: null,
        msg: 'instrumentation_v2_intake_profile_unavailable'
      });
      checked.push({ recipeId, mode, rejected: body.msg });
    }
  }
  evidence(service.name + '-blocked', { platform, profile: 'external-none', checked });
}

export async function checkHybridAuthentication(page: Page, tag: string) {
  await test.step('An anonymous Collector accepts Swift but rejects managed Hybrid credentials', async () => {
    const id = 'hertzbeat_hybrid_collector';
    const service = { name: tag + '-noauth', namespace: 'orders', environment: 'staging', serviceInstanceId: 'edge' };
    await page.goto('/observability/integration');
    await selectRecipe(page, { id });
    const platform = await chooseSenderPlatform(page);
    await enterService(page, service);
    await configureSource(page, id, service.name);
    await button(page, 'Next').click();
    await button(page, 'Use an existing token').click();
    const token = page.getByLabel('API token', { exact: true });
    await token.fill('synthetic-local-value');
    const generate = button(page, 'Generate guide');
    await expect(generate).toBeEnabled();
    await button(page, /^External OpenTelemetry Collector/).click();
    await expect(page.getByText(/Hybrid requires an OTLP HTTP endpoint with a bearer token/)).toBeVisible();
    await expect(generate).toBeDisabled();
    await expect(token).toHaveCount(0);
    await expect(button(page, 'Create access token')).toHaveCount(0);
    await expect(page.locator('aside code')).toHaveCount(0);
    await capture(page, service.name + '-blocked');
    await page.locator('[data-intake-route="server"]').click();
    await expect(button(page, 'Create access token')).toBeEnabled();
    await expect(generate).toBeDisabled();
    await rejectHybridRequests(page, service, platform);
  });
}
