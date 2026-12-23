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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { api, button, capture, evidence, expect, responseData, test } from './browser';
import { edge } from './managed';
import { verifyDisabledGateway } from './pr-intake';
import { evidenceRoot } from './sandbox';
import { signals, withGuide } from './wizard';

type Entry = {
  collector: { name: string; status: number; id: number; version: string };
  dispatchMonitorNum: number;
  runtimeStatus: {
    schemaVersion: number;
    otlpGateway: { state: string; supportedTransports: string[] };
    enabled: boolean;
    state: string;
    pid: number;
    activeRevision: number;
    desiredRevision: number;
    failureCode: string;
  } | null;
};
type Result = { content: Entry[]; totalElements: number };
const route = '/api/collector';
const heading = (name: string) => 'Collector details: ' + name;
const nameOf = (tag: string) => 'edge-' + tag;
const read = async (page: Page, name: string) => {
  const found = await api<Result>(page, route + '?pageIndex=0&pageSize=8&name=' + name);
  return found.content.find(x => x.collector.name === name);
};
async function select(page: Page, name: string) {
  await page.goto('/settings/collectors');
  const box = page.getByPlaceholder('Search collectors');
  await box.fill(name);
  const [r] = await Promise.all([
    page.waitForResponse(reply => {
      const url = new URL(reply.url());
      return reply.request().method() === 'GET' && url.pathname === route && url.searchParams.get('name') === name;
    }),
    box.press('Enter')
  ]);
  expect(new URL(r.url()).searchParams.get('name')).toBe(name);
  const result = await responseData<Result>(r);
  expect(result.totalElements).toBe(1);
  expect(result.content[0].collector.name).toBe(name);
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  return { row, ...result.content[0] };
}

async function healthy(page: Page, tag: string, step: number) {
  const name = nameOf(tag);
  const { go: child } = JSON.parse(
    readFileSync(join(evidenceRoot(), 'facts', tag + '-process-' + step + '.json'), 'utf8')
  ) as { go: number };
  expect(child).toBeGreaterThan(0);
  await expect
    .poll(async () => (await read(page, name))?.runtimeStatus?.pid, { timeout: 65_000, intervals: [500, 1500, 2500] })
    .toBe(child);
  const { row, collector, runtimeStatus: runtime } = await select(page, name);
  expect(collector).toMatchObject({ name, status: 0 });
  expect(runtime).toMatchObject({
    schemaVersion: 3,
    otlpGateway: { state: 'DISABLED', supportedTransports: [] },
    enabled: true,
    state: 'RUNNING',
    pid: child,
    failureCode: 'NONE'
  });
  expect(runtime!.activeRevision).toBeGreaterThan(0);
  expect(runtime!.activeRevision).toBe(runtime!.desiredRevision);
  await expect(row.getByRole('cell', { name: 'Online', exact: true })).toBeVisible();
  await expect(row).toContainText('Hybrid Collector');
  await button(row, 'View ' + name + ' details').click();
  const details = page.getByRole('dialog', { name: heading(name) });
  await expect(details).toContainText(collector.version);
  await expect(details).toContainText('RUNNING');
  await expect(details).toContainText('Desired ' + runtime!.desiredRevision + ' · Active ' + runtime!.activeRevision);
  await capture(page, tag + '-online-' + step);
  if (step === 1) await verifyDisabledGateway(page, details, tag);
  await button(details, 'Close Collector details').click();
  await expect(details).toBeHidden();
  return {
    id: collector.id,
    schema: runtime!.schemaVersion,
    gateway: runtime!.otlpGateway.state,
    pid: runtime!.pid,
    revision: runtime!.activeRevision
  };
}

async function offline(page: Page, tag: string, id: number) {
  const name = nameOf(tag);
  await expect.poll(async () => (await read(page, name))?.collector.status, { timeout: 20_000 }).toBe(1);
  const { row, collector, dispatchMonitorNum, runtimeStatus } = await select(page, name);
  expect(collector).toMatchObject({ id, status: 1 });
  expect(dispatchMonitorNum).toBe(0);
  expect(runtimeStatus).toBeNull();
  await expect(row.getByRole('cell', { name: 'Offline', exact: true })).toBeVisible();
  await button(row, 'View ' + name + ' details').click();
  const details = page.getByRole('dialog', { name: heading(name) });
  await expect(details).toContainText('Not reported');
  await expect(details).not.toContainText('RUNNING');
  await capture(page, tag + '-offline');
  await button(details, 'Close Collector details').click();
  return { id, status: collector.status, runtimeStatus, dispatchMonitorNum };
}

test(
  'Collecting • search and inspect the same Hybrid identity through a full Java restart',
  { tag: '@collector-state' },
  async ({ page, tag }) => {
    test.setTimeout(290_000);
    await withGuide(page, tag, { id: 'hertzbeat_hybrid_collector', supported: signals }, async s => {
      const node = edge(s);
      try {
        await node.start();
        const first = await test.step('Match the online report to the packaged child and current revision', () =>
          healthy(page, tag, 1));
        await node.stop();
        const stopped = await test.step('Release the disconnected identity and hide stale runtime facts', () =>
          offline(page, tag, first.id));
        await node.start();
        const next = await test.step('Match the same registration to a new Java child', () => healthy(page, tag, 3));
        expect(next.id).toBe(first.id);
        expect(next.pid).not.toBe(first.pid);
        evidence(tag + '-collector', { first, stopped, next });
      } finally {
        await node.stop();
      }
    });
  }
);
