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
import type { Locator, Page, Request } from '@playwright/test';
import { api, button, capture, evidence, exchange, expect, input, request, responseData, test } from './browser';

async function profiles(page: Page, name: string) {
  const discovery = await api<{ defaultProfileId: string; profiles: Array<{ id: string; availability: string }> }>(
    page,
    '/api/instrumentation/intake-profiles'
  );
  const ids = discovery.profiles.filter(x => x.availability === 'available').map(x => x.id);
  expect(ids).toContain('server-direct');
  expect(ids).not.toContain('collector:' + name);
  expect(discovery.defaultProfileId).toBe('server-direct');
  return ids;
}

export async function verifyDisabledGateway(page: Page, details: Locator, tag: string) {
  const name = 'edge-' + tag;
  const endpoint = 'http://127.0.0.1:4318';
  const path = '/api/collector/' + name + '/instrumentation-intake';
  const read = async () => {
    const { content } = await api<{ content: { instrumentationIntake: object }[] }>(
      page,
      '/api/collector?pageIndex=0&pageSize=8&name=' + name
    );
    expect(content).toHaveLength(1);
    return content[0].instrumentationIntake;
  };
  const configure = button(details, 'Configure ' + name + ' OTLP intake address');
  const form = page.getByRole('dialog', { name: 'OTLP gateway for ' + name, exact: true });
  const address = input(form, 'OTLP HTTP/protobuf HTTP(S) endpoint');
  const save = button(form, 'Save advertisement');
  const initial = await read();
  expect(initial).toMatchObject({ collectorId: name, errorCode: 'intake_not_advertised' });
  await test.step('Reject obsolete server ownership and unsafe endpoints without changing the registration', async () => {
    const response = await request(page, path, 'PUT', {
      schemaVersion: 1,
      gateway: 'server',
      capabilities: ['otlp_http_protobuf'],
      otlpHttpEndpoint: endpoint,
      otlpGrpcEndpoint: null
    });
    const rejected = (await response.json()) as { code: number; data: unknown };
    expect(rejected.code).toEqual(expect.any(Number));
    expect(rejected.code).not.toBe(0);
    expect(rejected.data).toBeNull();
    await configure.click();
    await expect(form.getByRole('checkbox', { name: 'OTLP HTTP/protobuf' })).toBeChecked();
    const sent: string[] = [];
    const listen = (r: Request) => {
      if (new URL(r.url()).pathname === path) sent.push(r.method());
    };
    page.on('request', listen);
    try {
      await address.fill(endpoint + '?bad=1');
      await save.click();
      await expect(form).toContainText('Use safe HTTP or HTTPS endpoints');
      expect(await read()).toEqual(initial);
      expect(sent).toEqual([]);
    } finally {
      page.off('request', listen);
    }
  });
  await test.step('A running child with a disabled gateway must not become an intake destination', async () => {
    await address.fill(endpoint);
    const saved = await responseData(await exchange(page, 'PUT', path, () => save.click()));
    expect(saved).toMatchObject({
      collectorId: name,
      state: 'unavailable',
      gateway: null,
      capabilities: [],
      errorCode: 'intake_advertisement_unavailable',
      otlpHttpEndpoint: null,
      otlpGrpcEndpoint: null
    });
    await expect(form).toBeHidden();
    expect(await read()).toEqual(saved);
    await expect(details).toContainText('Advertisement is currently unavailable.');
    const available = await profiles(page, name);
    evidence(tag + '-intake', { available, saved });
    await capture(page, tag + '-intake');
  });
  await test.step('Clear the pending address and read the original intake configuration back', async () => {
    await configure.click();
    await button(form, 'Clear advertisement').click();
    const confirm = page.getByRole('dialog', { name: 'Clear intake advertisement for ' + name + '?' });
    const reset = await responseData(
      await exchange(page, 'DELETE', path, () => button(confirm, 'Clear advertisement').click())
    );
    await expect(form).toBeHidden();
    expect(reset).toEqual(initial);
    expect(await read()).toEqual(initial);
    await profiles(page, name);
  });
}
