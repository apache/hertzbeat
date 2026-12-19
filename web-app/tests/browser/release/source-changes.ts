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
  LaunchTarget,
  RenderResponse
} from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { chooseSenderPlatform } from '../telemetry-platform';
import { button, capture, exchange, expect, input, responseData, test } from './browser';
import { copyBlocks, enterService, issue, revoke, selectRecipe, sha256 } from './wizard';

export function checkKubernetes(launch: LaunchTarget, blocks: Record<string, string>) {
  const { target, container, namespace } = launch;
  expect(Object.keys(blocks).sort()).toEqual(['configure_exporter', 'configure_private_file', 'send_kubernetes']);
  const keys = blocks.configure_exporter
    .split('\n')
    .map(line => /^([A-Z_]+)=/.exec(line)?.[1])
    .sort();
  expect(keys).not.toContain(undefined);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys).toEqual(
    expect.arrayContaining(['OTEL_SERVICE_NAME', 'OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_EXPORTER_OTLP_PROTOCOL'])
  );
  // Restore only the credential field. Never hash clipboard credentials or treat other values as placeholders.
  const template = blocks.configure_exporter
    .split('\n')
    .map(line => {
      if (!line.startsWith('OTEL_EXPORTER_OTLP_HEADERS=')) return line;
      const prefix = 'OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20';
      expect(line.startsWith(prefix) && line.length > prefix.length).toBe(true);
      return prefix + '${HERTZBEAT_TOKEN}';
    })
    .join('\n');
  const fingerprint = sha256(template).slice(0, 16);
  const service = /^OTEL_SERVICE_NAME=(.+)$/m.exec(template)![1].replaceAll('/', '@');
  const directory = '$HOME/.config/hertzbeat/' + service + '/' + fingerprint;
  expect(blocks.configure_private_file).toContain('dir="' + directory + '"');
  const secret = 'hertzbeat-otel.' + target + '.' + container + '.' + fingerprint;
  const kubectl = 'kubectl -n ' + namespace;
  const apply = kubectl + ' apply --server-side --field-manager=hertzbeat-otel-' + container;
  const send = blocks.send_kubernetes;
  expect(send).not.toMatch(/set env |--force-conflicts|envFrom:|Authorization|HERTZBEAT_TOKEN/);
  expect(send).toContain('set -eo pipefail\n  for key in ' + keys.join(' ') + '; do\n    grep -q "^$key=."');
  expect(send).toContain(apply + ' "$@" -f - <<\'DEPLOYMENT\'');
  const refs = keys.map(
    key => `          - name: ${key}
            valueFrom:
              secretKeyRef: {name: ${secret}, key: ${key}}`
  );
  expect(send).toContain(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: '${target}'
spec:
  template:
    spec:
      containers:
      - name: '${container}'
        env:
${refs.join('\n')}
DEPLOYMENT\n`);
  expect(send).toContain(
    `apply_hertzbeat_env --dry-run=server\n  ${kubectl} create secret generic ${secret} --from-env-file="${directory}/otel.env"`
  );
  expect(send).toContain('--dry-run=client -o yaml | ' + apply + ' -f -\n  apply_hertzbeat_env\n');
  expect(send).toContain(
    `if [ "$generation" = "$updated" ]; then\n    ${kubectl} rollout restart deployment/${target}\n  fi`
  );
  expect(send).toContain(kubectl + ' rollout status deployment/' + target + ' --timeout=180s');
  return secret;
}

export async function openGuide(page: Page, token: string) {
  await button(page, 'Use an existing token').click();
  await page.getByLabel('API token', { exact: true }).fill(token);
  const response = await exchange(page, 'POST', '/api/instrumentation/render', () =>
    button(page, 'Generate guide').click()
  );
  const guide = await responseData<RenderResponse>(response);
  return { guide, requested: response.request().postDataJSON() as { environment: string; setup: unknown } };
}

async function switchJava(page: Page, tag: string, token: string, deployment: 'Docker' | 'Kubernetes') {
  await selectRecipe(page, { id: 'java', choice: 'Java JAR' });
  const platform = await chooseSenderPlatform(page);
  const service = { name: 'checkout-' + tag, environment: 'staging', namespace: 'shop', serviceInstanceId: 'worker' };
  await enterService(page, service);
  const jar = 'build/checkout.jar';
  await input(page, 'Application entry file').fill(jar);
  const sample = page.getByRole('radio', { name: 'Run the example first' });
  await sample.check();
  await button(page, 'Next').click();
  await page.getByRole('radio', { name: 'OTLP gRPC' }).check();
  await button(page, 'Previous').click();
  await expect(sample).toBeChecked();
  await button(page, 'Previous').click();
  await button(page, 'Spring Boot').click();
  await expect(button(page, 'Host / VM')).toHaveAttribute('aria-pressed', 'true');
  await button(page, deployment).click();
  await button(page, 'Continue').click();
  await expect(sample).toHaveCount(0);
  const docker = deployment === 'Docker';
  const launch = docker
    ? { mode: 'docker', target: 'shop/' + tag + ':1.0' }
    : { mode: 'kubernetes', target: tag, namespace: 'infra', container: 'web' };
  await expect(button(page, 'Next')).toBeDisabled();
  if (docker) {
    await expect(input(page, 'Application entry file')).toHaveValue(jar);
    await input(page, 'Image name and tag').fill(launch.target);
  } else {
    await expect(input(page, 'Application entry file')).toHaveCount(0);
    await input(page, 'Deployment name').fill(tag);
    await input(page, 'Kubernetes namespace').fill('infra');
    await input(page, 'Application container').fill('web');
  }
  await expect(input(page, 'Service namespace')).toHaveValue(service.namespace);
  await expect(input(page, 'Service instance ID (optional)')).toHaveValue(service.serviceInstanceId);
  await expect(page.getByRole('radio', { name: 'Linux ' + platform.slice(6).toUpperCase() })).toBeChecked();
  await button(page, 'Next').click();
  await expect(page.getByRole('radio', { name: 'OTLP gRPC' })).toBeChecked();
  const { guide, requested } = await openGuide(page, token);
  expect(guide.service).toEqual(service);
  expect(guide.recipeId).toBe('java_spring_boot_zero_code');
  expect(requested).toMatchObject({
    environment: deployment.toLowerCase(),
    platform,
    setup: { ...(docker ? { entrypoint: jar } : {}), launch, transport: 'grpc' }
  });
  await expect(page.locator('[data-optional="example"], [data-optional="script"]')).toHaveCount(0);
  await expect(page.locator('[data-first-action]')).toHaveAttribute('data-first-action', 'application');
  expect(guide.blocks.some(block => block.id === 'start_script_command')).toBe(false);
  const { blocks, hashes } = await copyBlocks(page, guide, token);
  const directory = service.name + '/' + hashes.configure_exporter.slice(0, 16);
  expect(blocks.configure_private_file).toContain('dir="$HOME/.config/hertzbeat/' + directory + '"');
  expect(blocks.configure_exporter?.includes('OTEL_EXPORTER_OTLP_PROTOCOL=grpc')).toBe(true);
  expect(blocks.configure_exporter?.includes('export ')).toBe(false);
  expect(blocks).not.toHaveProperty('start_start_command');
  if (docker) {
    expect(blocks.configure_image).toContain('CMD ["java", "-jar", "' + jar + '"]');
    expect(blocks.configure_image).toContain('JAVA_TOOL_OPTIONS=-javaagent:/opt/opentelemetry-javaagent.jar');
    expect(blocks.send_docker).toContain(
      '--env-file "$HOME/.config/hertzbeat/' + directory + '/otel.env" ' + launch.target
    );
  } else {
    expect(blocks.send_kubernetes).toContain('--from-env-file="$HOME/.config/hertzbeat/' + directory + '/otel.env"');
    expect(blocks.send_kubernetes).toContain('key: OTEL_RESOURCE_ATTRIBUTES');
    checkKubernetes(launch, blocks);
  }
  await page.locator('[data-guide-block="send_' + deployment.toLowerCase() + '"]').scrollIntoViewIfNeeded();
  await capture(page, tag + '-' + deployment.toLowerCase());
  if (!docker) await reconfigureKubernetes(page, token, launch, guide, blocks);
  await button(page, 'Start over').click();
}

async function reconfigureKubernetes(
  page: Page,
  token: string,
  launch: LaunchTarget & { target: string },
  guide: RenderResponse,
  initial: Record<string, string>
) {
  const tag = launch.target;
  const service = guide.service;
  const original = checkKubernetes(launch, initial);
  const changed = await test.step('Keep the old Secret for rollback when only the service scope changes', async () => {
    await button(page, 'Edit').click();
    await input(page, 'Service environment').fill('canary');
    await button(page, 'Next').click();
    const next = await openGuide(page, token);
    expect(next.requested).toMatchObject({ environment: 'kubernetes', setup: { launch } });
    expect(next.guide.service).toEqual({ ...service, environment: 'canary' });
    const copied = await copyBlocks(page, next.guide, token);
    const keys = (text: string) => text.split('\n').map(line => line.split('=', 1)[0]);
    expect(keys(copied.blocks.configure_exporter)).toEqual(keys(initial.configure_exporter));
    const secret = checkKubernetes(launch, copied.blocks);
    expect(secret).not.toBe(original);
    expect(copied.blocks.send_kubernetes).not.toContain(original);
    expect(initial.send_kubernetes).not.toContain(secret);
    return { secret, hashes: copied.hashes };
  });
  await test.step('Rotate just the token and restart with the same Secret references', async () => {
    const name = tag + '-rotation';
    try {
      await button(page, 'Edit').click();
      await button(page, 'Next').click();
      await expect(button(page, 'Generate guide')).toBeEnabled();
      await expect(page.getByLabel('API token', { exact: true })).toHaveCount(0);
      await button(page, 'Change token').click();
      await expect(button(page, 'Generate guide')).toBeDisabled();
      const rotated = await issue(page, name);
      expect(rotated !== token).toBe(true);
      await expect(button(page, 'Change token')).toHaveCount(0);
      await button(page, 'I saved this token').click();
      const response = await exchange(page, 'POST', '/api/instrumentation/render', () =>
        button(page, 'Generate guide').click()
      );
      const next = await responseData<RenderResponse>(response);
      const copied = await copyBlocks(page, next, rotated);
      expect(copied.protectedIds).toEqual(['configure_exporter']);
      expect(copied.hashes).toEqual(changed.hashes);
      expect(checkKubernetes(launch, copied.blocks)).toBe(changed.secret);
    } finally {
      await revoke(page, name);
    }
  });
  const reduced = await test.step('Clear optional attributes and regenerate for the same Deployment', async () => {
    await button(page, 'Edit').click();
    await enterService(page, { name: service.name, namespace: '', environment: '', serviceInstanceId: '' });
    await button(page, 'Next').click();
    const next = await openGuide(page, token);
    expect(next.requested).toMatchObject({ environment: 'kubernetes', setup: { launch } });
    expect(next.guide.service).toEqual({ name: service.name });
    expect(next.guide.intakeProfile.id).toBe(guide.intakeProfile.id);
    const copied = await copyBlocks(page, next.guide, token);
    expect(copied.blocks.configure_exporter.includes('OTEL_RESOURCE_ATTRIBUTES')).toBe(false);
    expect(copied.blocks.send_kubernetes).not.toContain('OTEL_RESOURCE_ATTRIBUTES');
    expect(copied.blocks.send_kubernetes).toContain('key: OTEL_EXPORTER_OTLP_HEADERS');
    const secret = checkKubernetes(launch, copied.blocks);
    expect(secret).not.toBe(changed.secret);
    expect(initial.send_kubernetes).not.toContain(secret);
    return { secret, exporter: copied.hashes.configure_exporter };
  });
  await test.step('Move a hyphenated name segment to the container and keep the Secrets separate', async () => {
    const split = tag.lastIndexOf('-');
    const other = { ...launch, target: tag.slice(0, split), container: tag.slice(split + 1) + '-web' };
    expect(other.target + '-' + other.container).toBe(tag + '-web');
    await button(page, 'Edit').click();
    await input(page, 'Deployment name').fill(other.target);
    await input(page, 'Application container').fill(other.container);
    await button(page, 'Next').click();
    const next = await openGuide(page, token);
    expect(next.requested).toMatchObject({ environment: 'kubernetes', setup: { launch: other } });
    const copied = await copyBlocks(page, next.guide, token);
    expect(copied.hashes.configure_exporter).toBe(reduced.exporter);
    expect(checkKubernetes(other, copied.blocks)).not.toBe(reduced.secret);
  });
}

async function switchHybrid(page: Page, tag: string, token: string) {
  await selectRecipe(page, { id: 'hertzbeat_file_logs' });
  await chooseSenderPlatform(page);
  const service = { name: tag, namespace: 'shop', environment: 'staging', serviceInstanceId: 'worker' };
  await enterService(page, service);
  await button(page, 'Use sample path /var/log/' + tag + '/*.log').click();
  const file = input(page, 'Log file or pattern');
  await expect(file).toHaveValue('/var/log/' + tag + '/*.log');
  const path = '/var/log/' + tag + '/app.log';
  await file.fill(path);
  await expect(page.getByText(/guide will not write to that file/)).toBeVisible();
  await input(page, 'Collector ID').fill('edge-' + tag);
  await input(page, 'Manager host').fill('127.0.0.1');
  await button(page, 'Next').click();
  const { guide } = await openGuide(page, token);
  const { blocks } = await copyBlocks(page, guide, token);
  expect(blocks.configure_source?.includes(path)).toBe(true);
  expect(Object.keys(blocks)).not.toContain('create_sample');
  expect(Object.keys(blocks)).not.toContain('append_sample');
  await expect(page.locator('[data-preflight]')).toContainText("test -r '" + path + "'");
  await expect(page.getByRole('checkbox', { name: /^Use application logs/ })).toHaveCount(0);
  await expect(page.locator('[data-guide-traffic]')).toContainText('have the application append');
  await capture(page, tag + '-single-file');
  await button(page, 'Edit').click();
  await expect(file).toHaveValue(path);
  await button(page, 'Previous').click();
  await selectRecipe(page, { id: 'hertzbeat_host_metrics' });
  await expect(input(page, 'Service name')).toHaveValue(tag);
  await expect(input(page, 'Service namespace')).toHaveValue('shop');
  await expect(input(page, 'Manager host')).toHaveValue('127.0.0.1');
  await expect(input(page, 'Collector ID')).toHaveValue('edge-' + tag);
  await expect(file).toHaveCount(0);
  await button(page, 'Next').click();
  await expect(button(page, 'Generate guide')).toBeDisabled();
  await expect(button(page, 'Create access token')).toBeVisible();
  await button(page, 'Start over').click();
}

export async function checkSourceChanges(page: Page, tag: string, token: string) {
  for (const env of ['Docker', 'Kubernetes'] as const)
    await test.step('Switch Java framework and deployment to ' + env, () => switchJava(page, tag, token, env));
  await test.step('Protect existing log files and keep shared Hybrid settings when switching sources', () =>
    switchHybrid(page, tag, token));
}
