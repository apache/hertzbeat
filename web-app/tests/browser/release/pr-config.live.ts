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
import { once } from 'node:events';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { api, button, capture, evidence, exchange, expect, responseData, test } from './browser';
import { edge, privateLogs } from './managed';
import { prove, query, scrapeSeries } from './readback';
import { observe, startCheck, withGuide } from './wizard';

type Config = {
  schemaVersion: number;
  revision: number;
  hostMetricsEnabled: boolean;
  hostMetricsInterval: string;
  environment: string;
  prometheusTargets: Array<{ name: string; endpoint: string; interval: string }>;
  fileLogSources: Array<{ name: string; pathProfile: string }>;
};
type Runtime = {
  state: string;
  pid: number;
  activeRevision: number;
  desiredRevision: number;
  sources: { type: string; name: string; state: string }[];
};
type Node = ReturnType<typeof edge>;

function controller(page: Page, tag: string, node: Node) {
  const name = 'edge-' + tag;
  const path = '/api/collector/' + name + '/runtime-config';
  const dialog = page.getByRole('dialog', { name: 'Managed runtime for ' + name });
  const active = async () => {
    const result = await api<{ content: { runtimeStatus: Runtime | null }[] }>(
      page,
      '/api/collector?pageIndex=0&pageSize=8&name=' + name
    );
    return result.content[0]?.runtimeStatus;
  };
  const read = () => api<Config>(page, path);
  async function open(revision: number) {
    await expect
      .poll(active, { timeout: 60_000, intervals: [600, 1500, 2400] })
      .toMatchObject({ state: 'RUNNING', activeRevision: revision, desiredRevision: revision });
    await page.goto('/settings/collectors');
    const box = page.getByPlaceholder('Search collectors');
    await box.fill(name);
    await box.press('Enter');
    const row = page.getByRole('row').filter({ hasText: name });
    await expect(row).toContainText('Hybrid Collector');
    await button(row, 'View ' + name + ' details').click();
    const details = page.getByRole('dialog', { name: 'Collector details: ' + name });
    await expect(details).toContainText('Desired ' + revision + ' · Active ' + revision);
    const response = await exchange(page, 'GET', path, () =>
      button(details, 'Configure ' + name + ' Hybrid runtime').click()
    );
    const current = await responseData<Config>(response);
    expect(current).toMatchObject({ schemaVersion: 3, revision });
    await expect(dialog).toContainText('Schema 3 · revision ' + revision);
    return current;
  }
  async function save(form: Locator, revision: number) {
    const label = revision === 2 ? 'Save runtime config' : 'Save source changes';
    const r = await exchange(page, 'PUT', path, () => button(form, label).click());
    const submitted: unknown = r.request().postDataJSON();
    expect(submitted).toMatchObject({ schemaVersion: 3, revision });
    const updated = await responseData<Config>(r);
    expect(updated).toEqual(submitted);
    await expect(form).toBeHidden();
    expect(await read()).toEqual(updated);
    await expect
      .poll(active, { timeout: 62_000, intervals: [700, 2000, 3000] })
      .toMatchObject({ state: 'RUNNING', activeRevision: revision, desiredRevision: revision });
    await node.reconfigured();
    const report = (await active())!;
    evidence(tag + '-revision-' + revision, {
      updated,
      report: {
        pid: report.pid,
        active: report.activeRevision,
        desired: report.desiredRevision,
        sources: report.sources.map(({ name, type, state }) => ({ name, type, state }))
      }
    });
    return updated;
  }
  return { dialog, open, save };
}

async function configure(page: Page, tag: string, node: Node) {
  const editor = controller(page, tag, node);
  await test.step('Save core settings and wait for the new revision and process', async () => {
    const first = await editor.open(1);
    expect(first).toMatchObject({ hostMetricsInterval: 'PT10S', prometheusTargets: [], fileLogSources: [] });
    const toggle = editor.dialog.getByRole('switch');
    if (await toggle.isChecked()) await toggle.click();
    await editor.dialog.getByLabel('Host metrics interval (seconds)').fill('20');
    await editor.dialog.getByLabel('Host metrics interval (seconds)').blur();
    await capture(page, tag + '-core');
    const saved = await editor.save(editor.dialog, 2);
    expect(saved).toEqual({ ...first, revision: 2, hostMetricsEnabled: false, hostMetricsInterval: 'PT20S' });
  });
  await test.step('Apply a named file profile while retaining the core settings', async () => {
    const before = await editor.open(2);
    await button(editor.dialog, 'Manage FileLog sources').click();
    const form = page.getByRole('dialog', { name: 'FileLog sources for edge-' + tag });
    await button(form, 'Add FileLog source').click();
    await form.getByLabel('Source name').fill(tag);
    await form.getByLabel('Path profile reference name').fill('orders');
    await button(form, 'Apply source').click();
    await expect(button(form, 'Edit ' + tag)).toBeVisible();
    await capture(page, tag + '-file-source');
    const saved = await editor.save(form, 3);
    expect(saved).toEqual({ ...before, revision: 3, fileLogSources: [{ name: tag, pathProfile: 'orders' }] });
  });
  return editor;
}

test(
  'Collecting • apply managed revisions to a wizard installation and read changed sources',
  { tag: '@managed-config' },
  async ({ page, tag }) => {
    test.setTimeout(370_000);
    await withGuide(
      page,
      tag,
      { id: 'hertzbeat_file_logs', supported: ['logs'], instance: '127.0.0.1:19507' },
      async s => {
        const manager = await page.context().newPage();
        const node = edge(s);
        const folder = join(privateLogs(), tag);
        mkdirSync(folder, { mode: 0o700 });
        const file = join(folder, 'events.log');
        writeFileSync(file, 'old-' + tag + 'y'.repeat(1200) + '\n', { mode: 0o600 });
        const metric = 'managed_' + tag.replaceAll('-', '_') + '_orders';
        const scrapes: number[] = [];
        const exporter = createServer((req, res) => {
          if (req.url !== '/metrics' || req.method !== 'GET') {
            res.writeHead(404).end();
            return;
          }
          scrapes.push(Date.now());
          res
            .writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' })
            .end('# TYPE ' + metric + ' gauge\n' + metric + ' 7059\n');
        });
        exporter.listen(19507, '127.0.0.1');
        await once(exporter, 'listening');
        try {
          const addr = exporter.address();
          if (!addr || typeof addr === 'string') throw Error('Local exporter unavailable');
          const endpoint = 'http://127.0.0.1:' + addr.port + '/metrics';
          expect(new URL(endpoint).host).toBe(s.service.serviceInstanceId);
          await node.start();
          const editor = await configure(manager, tag, node);
          await test.step('Read the new line through the original wizard and Explore', async () => {
            await startCheck(s);
            const marker = tag + '-revision-3';
            appendFileSync(file, marker + '\n');
            await prove(s, await observe(s, ['logs']), [{ signal: 'logs', marker, exclude: 'old-' + tag }], 'updated');
          });
          await test.step('Apply a real exporter without replacing the approved file source', async () => {
            const before = await editor.open(3);
            await button(editor.dialog, 'Manage Prometheus targets').click();
            const form = manager.getByRole('dialog', { name: 'Prometheus sources for edge-' + tag });
            await button(form, 'Add Prometheus target').click();
            await form.getByLabel('Target name').fill(tag);
            await form.getByLabel('HTTP(S) endpoint').fill(endpoint);
            await form.getByLabel('Scrape interval (seconds)').fill('10');
            await form.getByLabel('Timeout (seconds)').fill('3');
            await button(form, 'Apply target').click();
            await expect(button(form, 'Edit ' + tag)).toBeVisible();
            await capture(manager, tag + '-prom-source');
            const saved = await editor.save(form, 4);
            expect(saved.fileLogSources).toEqual(before.fileLogSources);
            expect(saved.prometheusTargets).toMatchObject([
              { name: tag, endpoint, interval: 'PT10S', timeout: 'PT3S' }
            ]);
            expect(await editor.open(4)).toEqual(saved);
          });
          await test.step('Check both live sources after the final revision in the service scope', async () => {
            const start = Date.now();
            const marker = tag + '-revision-4';
            appendFileSync(file, marker + '\n');
            await expect.poll(() => scrapes.some(t => t >= start), { timeout: 30_000 }).toBe(true);
            const read = (signal: 'logs' | 'metrics') =>
              query(s.service, { start, end: Date.now() }, signal === 'metrics' ? { signal, metric } : { signal });
            await expect
              .poll(async () => (await read('logs')).rows.map(r => r.body), { timeout: 30_000 })
              .toEqual([marker]);
            await expect
              .poll(
                async () =>
                  (await scrapeSeries(s.service)).rows
                    .filter(row => row.table_name === metric && Number(row.greptime_timestamp) >= start)
                    .map(r => Number(r.greptime_value)),
                { timeout: 40_000 }
              )
              .toContain(7059);
            const metrics = await read('metrics'),
              logs = await read('logs');
            expect(metrics.rows.map(row => Number(row.greptime_value))).toContain(7059);
            expect(logs.rows.map(row => row.body)).toEqual([marker]);
            evidence(tag + '-changed-sources', { scrapes, metric, metrics, logs, time: { start, end: Date.now() } });
          });
        } finally {
          await manager.close();
          exporter.closeAllConnections();
          exporter.close();
          await node.stop();
        }
      }
    );
  }
);
